using System.Runtime.InteropServices;
using OpenSkydive.Win.Shell;
using static OpenSkydive.CommandBar.WasapiInterop;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Shared-mode WASAPI microphone capture producing 16 kHz mono 16-bit PCM via Core Audio
/// (<c>IMMDeviceEnumerator</c> + <c>IAudioClient</c> with <c>AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM</c>).
/// Used as a fallback when legacy <c>winmm.dll</c> capture fails (format mismatch, mapper issues,
/// or communications-only default endpoints), and to detect active capture endpoints when
/// <c>waveInGetNumDevs()</c> reports zero.
/// </summary>
public sealed class WasapiCapture : IDisposable
{
    const long BufferDuration100Ns = 2_000_000; // 200 ms
    const int SampleRate = 16000;

    Thread? worker;
    ManualResetEventSlim? stopEvent;
    volatile bool running;

    /// <summary>Last HRESULT from a failed <see cref="Start"/>, or 0 on success.</summary>
    public int LastHResult { get; private set; }

    /// <summary>True when WASAPI failed with <c>E_ACCESSDENIED</c> (microphone privacy blocked).</summary>
    public bool AccessDenied => LastHResult == E_ACCESSDENIED;

    /// <summary>Number of active Core Audio capture endpoints, or -1 if Core Audio enumeration failed.</summary>
    public static int CountActiveDevices()
    {
        IMMDeviceEnumerator? enumerator = null;
        IMMDeviceCollection? collection = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            if (enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, out collection) != 0 || collection is null)
                return -1;
            return collection.GetCount(out var count) == 0 ? (int)count : -1;
        }
        catch { return -1; }
        finally { Release(collection); Release(enumerator); }
    }

    public static bool HasActiveCaptureDevice() => CountActiveDevices() > 0;

    /// <summary>Compact diagnostic summary of Core Audio capture endpoints for support logs.</summary>
    public static string ProbeSummary()
    {
        IMMDeviceEnumerator? enumerator = null;
        IMMDeviceCollection? collection = null;
        IMMDevice? consoleDev = null;
        IMMDevice? commsDev = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            var enumHr = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, out collection);
            uint count = 0;
            if (enumHr == 0 && collection is not null) collection.GetCount(out count);
            var consoleHr = enumerator.GetDefaultAudioEndpoint(eCapture, eConsole, out consoleDev);
            var commsHr = enumerator.GetDefaultAudioEndpoint(eCapture, eCommunications, out commsDev);
            return $"wasapi active={count} enum=0x{enumHr:X8} console=0x{consoleHr:X8} comms=0x{commsHr:X8}";
        }
        catch (Exception ex) { return $"wasapi probe error=0x{ex.HResult:X8}"; }
        finally { Release(commsDev); Release(consoleDev); Release(collection); Release(enumerator); }
    }

    /// <summary>Starts shared-mode WASAPI capture; returns null on success or an error ending with (0x…).</summary>
    public string? Start(Action<byte[]> onPcm, Action<double> onLevel)
    {
        Stop();
        LastHResult = 0;
        var ready = new ManualResetEventSlim(false);
        var gate = new ManualResetEventSlim(false);
        stopEvent = gate;
        string? startErr = null;
        int startHr = 0;
        running = true;

        var thread = new Thread(() => Run(onPcm, onLevel, ready, gate, out startErr, out startHr))
        {
            IsBackground = true,
            Name = "OpenSkydive.WasapiCapture",
        };
        thread.SetApartmentState(ApartmentState.MTA);
        worker = thread;
        thread.Start();

        if (!ready.Wait(TimeSpan.FromSeconds(3)))
        {
            Stop();
            LastHResult = unchecked((int)0x800705B4); // ERROR_TIMEOUT
            return "WASAPI capture timed out (0x800705B4)";
        }
        ready.Dispose();
        LastHResult = startHr;
        if (startErr is not null) Stop();
        return startErr;
    }

    void Run(Action<byte[]> onPcm, Action<double> onLevel, ManualResetEventSlim ready, ManualResetEventSlim gate, out string? error, out int hrOut)
    {
        error = null;
        hrOut = 0;
        IMMDeviceEnumerator? enumerator = null;
        IMMDevice? activeDev = null;
        IAudioClient? client = null;
        IAudioCaptureClient? capture = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            var candidates = CollectCandidates(enumerator, out var probeDetail);
            if (candidates.Count == 0)
            {
                hrOut = unchecked((int)0x80070490); // ERROR_NOT_FOUND
                error = $"WASAPI found no active microphone ({probeDetail}) (0x{hrOut:X8})";
                ready.Set();
                return;
            }

            var notes = new List<string>();
            int lastHr = 0;
            string? openedVia = null;
            foreach (var (label, dev) in candidates)
            {
                if (TryOpen(dev, out client, out capture, out var hr, out var step))
                {
                    activeDev = dev;
                    openedVia = label;
                    break;
                }
                notes.Add($"{label}:{step}=0x{hr:X8}");
                if (hr == E_ACCESSDENIED || lastHr == 0) lastHr = hr;
            }
            foreach (var (_, dev) in candidates) if (!ReferenceEquals(dev, activeDev)) Release(dev);

            if (client is null || capture is null)
            {
                hrOut = lastHr != 0 ? lastHr : unchecked((int)0x80004005);
                error = $"WASAPI capture failed [{string.Join(", ", notes)}] (0x{hrOut:X8})";
                ready.Set();
                return;
            }

            CrashLog.Write($"voice: WASAPI capture started via {openedVia}", null);
            ready.Set();
            CaptureLoop(capture, onPcm, onLevel, gate);
        }
        catch (Exception ex)
        {
            hrOut = ex.HResult;
            error = $"WASAPI exception: {ex.Message} (0x{ex.HResult:X8})";
            if (!ready.IsSet) ready.Set();
        }
        finally
        {
            try { client?.Stop(); } catch { }
            Release(capture);
            Release(client);
            Release(activeDev);
            Release(enumerator);
        }
    }

    static List<(string Label, IMMDevice Device)> CollectCandidates(IMMDeviceEnumerator enumerator, out string detail)
    {
        var list = new List<(string, IMMDevice)>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void TryAdd(string label, IMMDevice? dev)
        {
            if (dev is null) return;
            dev.GetId(out var id);
            if (!string.IsNullOrEmpty(id) && !seen.Add(id)) { Release(dev); return; }
            list.Add((label, dev));
        }

        var cHr = enumerator.GetDefaultAudioEndpoint(eCapture, eConsole, out var consoleDev);
        if (cHr == 0) TryAdd("console", consoleDev);
        var mHr = enumerator.GetDefaultAudioEndpoint(eCapture, eCommunications, out var commsDev);
        if (mHr == 0) TryAdd("comms", commsDev);

        var eHr = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE, out var col);
        uint count = 0;
        if (eHr == 0 && col is not null)
        {
            col.GetCount(out count);
            for (uint i = 0; i < count; i++)
                if (col.Item(i, out var dev) == 0) TryAdd($"active#{i}", dev);
            Release(col);
        }
        detail = $"active={count} console=0x{cHr:X8} comms=0x{mHr:X8} enum=0x{eHr:X8}";
        return list;
    }

    static bool TryOpen(IMMDevice device, out IAudioClient? client, out IAudioCaptureClient? capture, out int hr, out string step)
    {
        client = null;
        capture = null;
        var iidClient = IID_IAudioClient;
        hr = device.Activate(ref iidClient, CLSCTX_ALL, 0, out var clientObj);
        if (hr != 0 || clientObj is not IAudioClient ac) { step = "Activate"; return false; }

        var fmt = new WAVEFORMATEX
        {
            wFormatTag = 1,
            nChannels = 1,
            nSamplesPerSec = SampleRate,
            wBitsPerSample = 16,
            nBlockAlign = 2,
            nAvgBytesPerSec = SampleRate * 2,
            cbSize = 0,
        };
        var fmtPtr = Marshal.AllocHGlobal(Marshal.SizeOf<WAVEFORMATEX>());
        try
        {
            Marshal.StructureToPtr(fmt, fmtPtr, false);
            hr = ac.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, BufferDuration100Ns, 0, fmtPtr, 0);
        }
        finally { Marshal.FreeHGlobal(fmtPtr); }
        if (hr != 0) { Release(ac); step = "Initialize"; return false; }

        var iidCap = IID_IAudioCaptureClient;
        hr = ac.GetService(ref iidCap, out var capObj);
        if (hr != 0 || capObj is not IAudioCaptureClient cap) { Release(ac); step = "GetService"; return false; }

        hr = ac.Start();
        if (hr != 0) { Release(cap); Release(ac); step = "Start"; return false; }

        client = ac;
        capture = cap;
        step = "ok";
        return true;
    }

    void CaptureLoop(IAudioCaptureClient capture, Action<byte[]> onPcm, Action<double> onLevel, ManualResetEventSlim gate)
    {
        while (running)
        {
            while (running)
            {
                if (capture.GetNextPacketSize(out var nextFrames) != 0) return;
                if (nextFrames == 0) break;
                if (capture.GetBuffer(out var data, out var frames, out var flags, out _, out _) != 0) return;
                try
                {
                    if (frames > 0)
                    {
                        var bytes = (int)frames * 2;
                        var chunk = new byte[bytes];
                        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) == 0 && data != 0)
                            Marshal.Copy(data, chunk, 0, bytes);
                        onPcm(chunk);
                        onLevel(MicCapture.ComputeRms(chunk));
                    }
                }
                finally { capture.ReleaseBuffer(frames); }
            }
            gate.Wait(20);
        }
    }

    public void Stop()
    {
        running = false;
        stopEvent?.Set();
        var t = worker;
        worker = null;
        if (t is not null && t != Thread.CurrentThread) t.Join(500);
        stopEvent?.Dispose();
        stopEvent = null;
    }

    public void Dispose() => Stop();
}
