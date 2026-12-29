using System.Runtime.InteropServices;
using static OpenSkydive.CommandBar.EchoCaptureInterop;
using static OpenSkydive.CommandBar.WasapiInterop;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Plays silence on the default speakers while <see cref="EchoCapture"/> runs. The Voice Capture DSP reads what the
/// speakers play as its echo reference, and with nothing playing that reference delivers no packets: the DSP then
/// returned S_FALSE and no audio at all (branch-office laptop, 2026-12-27: about 190 reads in 2 s, none with audio).
/// A silent shared-mode stream keeps the reference flowing; it is in the default (media) category, so nothing is ducked.
/// </summary>
sealed class SilentRender : IDisposable
{
    static readonly Guid IID_IAudioRenderClient = new("F294ACFC-3146-4483-A7BF-ADDCA7C260E2");
    static readonly Guid IID_IAudioMeterInformation = new("C02216F6-8C67-4B5B-9D00-D008E73E0064");
    const long BufferDuration100Ns = 1_000_000; // 100 ms
    IAudioClient? client;
    IAudioRenderClient? render;
    IAudioMeterInformation? meter;
    Thread? worker;
    volatile bool running;

    [Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioRenderClient
    {
        [PreserveSig] int GetBuffer(uint numFramesRequested, out nint data);
        [PreserveSig] int ReleaseBuffer(uint numFramesWritten, uint flags);
    }

    [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioMeterInformation
    {
        [PreserveSig] int GetPeakValue(out float peak);
    }

    /// <summary>The speakers' peak level now (0..1, everything they play), or null when it cannot be read.</summary>
    public float? Peak() => meter is not null && meter.GetPeakValue(out var p) == 0 ? p : null;

    /// <summary>Starts the silent stream; null on success, else why not (echo cancellation may still work).</summary>
    public string? Start()
    {
        IMMDeviceEnumerator? e = null;
        IMMDevice? dev = null;
        nint format = 0;
        try
        {
            e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            if (e.GetDefaultAudioEndpoint(eRender, eConsole, out dev) != 0 || dev is null) return "no speakers";
            var iid = IID_IAudioClient;
            if (dev.Activate(ref iid, CLSCTX_ALL, 0, out var obj) != 0 || obj is not IAudioClient ac) return "activate";
            client = ac;
            var miid = IID_IAudioMeterInformation;
            if (dev.Activate(ref miid, CLSCTX_ALL, 0, out var m) == 0) meter = m as IAudioMeterInformation;
            if (ac.GetMixFormat(out format) != 0 || format == 0) return "mix format";
            if (ac.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, BufferDuration100Ns, 0, format, 0) is var hr && hr != 0) return $"initialize 0x{hr:X8}";
            var riid = IID_IAudioRenderClient;
            if (ac.GetService(ref riid, out var svc) != 0 || svc is not IAudioRenderClient rc) return "render client";
            render = rc;
            if (ac.GetBufferSize(out var frames) != 0) return "buffer size";
            Fill(frames);
            if (ac.Start() != 0) return "start";
            running = true;
            worker = new Thread(() => Loop(frames)) { IsBackground = true, Name = "OpenSkydive.SilentRender" };
            worker.Start();
            return null;
        }
        catch (Exception ex) { return ex.Message; }
        finally
        {
            if (format != 0) Marshal.FreeCoTaskMem(format);
            Release(dev);
            Release(e);
        }
    }

    void Loop(uint frames)
    {
        try
        {
            while (running)
            {
                Thread.Sleep(20);
                if (client!.GetCurrentPadding(out var padding) == 0) Fill(frames - padding);
            }
        }
        catch { }
    }

    void Fill(uint frames)
    {
        if (frames == 0 || render is null) return;
        if (render.GetBuffer(frames, out _) == 0) render.ReleaseBuffer(frames, AUDCLNT_BUFFERFLAGS_SILENT);
    }

    public void Dispose()
    {
        running = false;
        worker?.Join(TimeSpan.FromSeconds(1));
        worker = null;
        try { client?.Stop(); } catch { }
        Release(render);
        Release(meter);
        meter = null;
        Release(client);
        render = null;
        client = null;
    }
}
