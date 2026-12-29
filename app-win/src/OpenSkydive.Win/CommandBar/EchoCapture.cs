using System.Runtime.InteropServices;
using OpenSkydive.Win.Shell;
using static OpenSkydive.CommandBar.EchoCaptureInterop;
using static OpenSkydive.CommandBar.WasapiInterop;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Microphone capture with the system's echo cancellation: the Windows Voice Capture DSP in source mode reads the
/// default microphone and the default speakers' output itself and returns the microphone with that output taken out,
/// as 16 kHz mono 16-bit PCM. Without it the microphone heard the computer's own voice from the speakers and only
/// the word filter kept it from coming back as a task (a Windows user, 2026-12-26: "开开声音麦克风也会听到就直接把ai说
/// 的话又输入进去了"). <see cref="Wanted"/> says when to use it; any failure falls back to plain capture (MicCapture).
/// Other apps are not ducked: the session opts out of the communications ducking Windows applies by default.
/// </summary>
public sealed class EchoCapture : IDisposable
{
    const int SampleRate = 16000;
    const float SpeakersQuiet = 0.001f; // -60 dBFS peak: above it something plays and zeros may be echo suppression
    const double MicHearsRms = 0.000316; // -70 dBFS
    Thread? worker;
    volatile bool running;
    Action? onFailed;

    /// <summary>
    /// Spoken feedback is on and plays from speakers (not headphones or a headset), and the user did not turn it off
    /// with OPENSKYDIVE_ECHO_CANCEL=0 (=1 forces it, for checks).
    /// </summary>
    public static bool Wanted()
    {
        switch (Environment.GetEnvironmentVariable("OPENSKYDIVE_ECHO_CANCEL"))
        {
            case "0": return false;
            case "1": return true;
        }
        return AppPrefs.Shared.SpeakReplies && !OutputIsPrivate();
    }

    /// <summary>The default output endpoint is headphones or a headset (wired or Bluetooth).</summary>
    public static bool OutputIsPrivate()
    {
        IMMDeviceEnumerator? e = null;
        IMMDevice? dev = null;
        try
        {
            e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            if (e.GetDefaultAudioEndpoint(eRender, eConsole, out dev) != 0 || dev is null) return false;
            if (dev.OpenPropertyStore(0, out var raw) != 0 || raw == 0) return false;
            var store = (IPropertyStore)Marshal.GetObjectForIUnknown(raw);
            Marshal.Release(raw);
            var key = new PROPERTYKEY { fmtid = PKEY_FormFactor, pid = 0 };
            var ok = store.GetValue(ref key, out var v) == 0 && (v.uintVal == 3 || v.uintVal == 5);
            Release(store);
            return ok;
        }
        catch { return false; }
        finally { Release(dev); Release(e); }
    }

    /// <summary>
    /// Starts capture; null on success, else why it could not (the caller falls back). <paramref name="onFailed"/>
    /// runs on the capture thread when the DSP stops working after a successful start, so the caller can go on with
    /// plain capture instead of listening to nothing.
    /// </summary>
    public string? Start(Action<byte[]> onPcm, Action<double> onLevel, Action? onFailed = null)
    {
        this.onFailed = onFailed;
        Stop();
        string? error = null;
        var ready = new ManualResetEventSlim(false);
        running = true;
        worker = new Thread(() => Run(onPcm, onLevel, ready, ref error)) { IsBackground = true, Name = "OpenSkydive.EchoCapture" };
        worker.SetApartmentState(ApartmentState.MTA);
        worker.Start();
        if (!ready.Wait(TimeSpan.FromSeconds(3))) { Stop(); return "echo cancellation timed out"; }
        if (error is not null) Stop();
        return error;
    }

    void Run(Action<byte[]> onPcm, Action<double> onLevel, ManualResetEventSlim ready, ref string? error)
    {
        object? dsp = null;
        MediaBuffer? buffer = null;
        SilentRender? silence = null;
        nint bufferUnk = 0, format = 0;
        try
        {
            OptOutOfDucking();
            silence = new SilentRender();
            if (silence.Start() is string silenceErr) CrashLog.Write($"voice: silent render failed ({silenceErr})", null);
            dsp = Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_CWMAudioAEC)!);
            var props = (IPropertyStore)dsp!;
            Set(props, PID_SYSTEM_MODE, PROPVARIANT.I4(SINGLE_CHANNEL_AEC));
            Set(props, PID_DMO_SOURCE_MODE, PROPVARIANT.Bool(true));
            if (DefaultIndexes() is int indexes) Set(props, PID_DEVICE_INDEXES, PROPVARIANT.I4(indexes));

            var media = (IMediaObject)dsp!;
            var wf = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = SampleRate, wBitsPerSample = 16, nBlockAlign = 2, nAvgBytesPerSec = SampleRate * 2 };
            format = Marshal.AllocCoTaskMem(Marshal.SizeOf<WAVEFORMATEX>());
            Marshal.StructureToPtr(wf, format, false);
            var type = new DMO_MEDIA_TYPE { majortype = MEDIATYPE_Audio, subtype = MEDIASUBTYPE_PCM, bFixedSizeSamples = 1, lSampleSize = 2, formattype = FORMAT_WaveFormatEx, cbFormat = (uint)Marshal.SizeOf<WAVEFORMATEX>(), pbFormat = format };
            Check(media.SetOutputType(0, ref type, 0), "output type");
            Check(media.AllocateStreamingResources(), "start");

            buffer = new MediaBuffer(SampleRate * 2); // one second
            bufferUnk = buffer.Pointer;
            var output = new DMO_OUTPUT_DATA_BUFFER();
            var started = DateTime.UtcNow;
            var first = true;
            int lastHr = 0, calls = 0;
            ready.Set();
            var chunk = new List<byte>(SampleRate / 5);
            var zeros = new ZeroWatch();
            while (running)
            {
                do
                {
                    buffer.Length = 0;
                    output = new DMO_OUTPUT_DATA_BUFFER { pBuffer = bufferUnk };
                    var hr = media.ProcessOutput(0, 1, ref output, out _);
                    lastHr = hr;
                    calls++;
                    if (hr < 0) throw new COMException("echo cancellation stopped", hr);
                    if (buffer.Length == 0) break;
                    var bytes = new byte[buffer.Length];
                    Marshal.Copy(buffer.Data, bytes, 0, bytes.Length);
                    chunk.AddRange(bytes);
                    if (first) { first = false; CrashLog.Write($"voice: echo-cancelled capture first audio after {(DateTime.UtcNow - started).TotalMilliseconds:F0} ms", null); }
                } while ((output.dwStatus & DMO_OUTPUT_DATA_BUFFERF_INCOMPLETE) != 0 && running);
                // A DSP that starts but never returns audio must not leave the microphone deaf: hand over.
                if (first && DateTime.UtcNow - started > TimeSpan.FromSeconds(2))
                    throw new TimeoutException($"no audio in 2 s ({calls} reads, last 0x{lastHr:X8}, status 0x{output.dwStatus:X})");
                if (chunk.Count >= SampleRate / 10 * 2) // 100 ms, as the plain capture delivers
                {
                    var pcm = chunk.ToArray();
                    chunk.Clear();
                    onPcm(pcm);
                    onLevel(MicCapture.ComputeRms(pcm));
                    // Exact zeros with the speakers silent: the DSP stopped listening (echo suppression only zeroes while they play).
                    // A quiet room can be zeroed too, so the microphone itself is asked before handing over.
                    if (zeros.Stuck(pcm, silence?.Peak() is not float peak || peak > SpeakersQuiet, DateTime.UtcNow) && !zeros.Clear(MicHears()))
                        throw new TimeoutException($"output stuck at digital zero for {ZeroWatch.Limit.TotalSeconds:F0} s with the speakers silent");
                }
                Thread.Sleep(10);
            }
            media.FreeStreamingResources();
        }
        catch (Exception ex)
        {
            var why = $"echo cancellation unavailable ({ex.Message}, 0x{ex.HResult:X8})";
            if (!ready.IsSet) { error ??= why; ready.Set(); }
            else if (running)
            {
                // After Start returned success nobody reads `error`: say so and hand over, never go silent.
                running = false;
                CrashLog.Write($"voice: {why} after start; plain capture; at {ex.StackTrace?.Split('\n').FirstOrDefault()?.Trim()}", null);
                onFailed?.Invoke();
            }
        }
        finally
        {
            Release(dsp);
            silence?.Dispose();
            buffer?.Dispose();
            if (format != 0) Marshal.FreeCoTaskMem(format);
        }
    }

    /// <summary>
    /// Whether the microphone itself hears the room (plain shared capture for about half a second, above -70 dBFS).
    /// Exact zeros from the DSP while the microphone hears something mean the DSP stopped listening.
    /// </summary>
    static bool MicHears()
    {
        double sum = 0; long n = 0;
        using var probe = new WasapiCapture();
        if (probe.Start(pcm => { for (var i = 0; i + 1 < pcm.Length; i += 2) { double s = (short)(pcm[i] | (pcm[i + 1] << 8)) / 32768.0; sum += s * s; n++; } }, _ => { }) is not null) return false;
        Thread.Sleep(600);
        probe.Stop();
        return n > 0 && Math.Sqrt(sum / n) > MicHearsRms;
    }

    static void Set(IPropertyStore props, uint pid, PROPVARIANT value)
    {
        var key = new PROPERTYKEY { fmtid = MFPKEY_WMAAECMA, pid = pid };
        Check(props.SetValue(ref key, ref value), $"property {pid}");
    }

    static void Check(int hr, string step) { if (hr < 0) throw new COMException(step, hr); }

    /// <summary>The DSP's device indexes (render in the high word, capture in the low) of the default endpoints.</summary>
    static int? DefaultIndexes()
    {
        static int? IndexOf(IMMDeviceEnumerator e, int flow)
        {
            IMMDevice? def = null;
            IMMDeviceCollection? all = null;
            try
            {
                if (e.GetDefaultAudioEndpoint(flow, eConsole, out def) != 0 || def is null || def.GetId(out var id) != 0) return null;
                if (e.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE, out all) != 0 || all is null || all.GetCount(out var n) != 0) return null;
                for (uint i = 0; i < n; i++)
                {
                    if (all.Item(i, out var d) != 0 || d is null) continue;
                    var same = d.GetId(out var other) == 0 && other == id;
                    Release(d);
                    if (same) return (int)i;
                }
                return null;
            }
            finally { Release(all); Release(def); }
        }
        IMMDeviceEnumerator? e = null;
        try
        {
            e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            return IndexOf(e, eRender) is int r && IndexOf(e, eCapture) is int c ? (r << 16) | c : null;
        }
        catch { return null; }
        finally { Release(e); }
    }

    /// <summary>Windows lowers other apps while a communications stream runs; this app's sessions say not to.</summary>
    static void OptOutOfDucking()
    {
        IMMDeviceEnumerator? e = null;
        try
        {
            e = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            foreach (var flow in new[] { eCapture, eRender })
            {
                if (e.GetDefaultAudioEndpoint(flow, eConsole, out var dev) != 0 || dev is null) continue;
                var iid = IID_IAudioSessionManager;
                if (dev.Activate(ref iid, CLSCTX_ALL, 0, out var mgr) == 0 && mgr is IAudioSessionManager m
                    && m.GetAudioSessionControl(0, 0, out var ctl) == 0 && ctl is IAudioSessionControl2 c2)
                {
                    c2.SetDuckingPreference(1);
                    Release(c2);
                }
                Release(mgr);
                Release(dev);
            }
        }
        catch (Exception ex) { CrashLog.Write($"voice: ducking opt-out failed (0x{ex.HResult:X8})", null); }
        finally { Release(e); }
    }

    public void Stop()
    {
        running = false;
        var t = worker;
        worker = null;
        if (t is not null && t != Thread.CurrentThread) t.Join(TimeSpan.FromSeconds(2));
    }

    public void Dispose() => Stop();
}
