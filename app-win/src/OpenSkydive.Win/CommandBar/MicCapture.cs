using System.Runtime.InteropServices;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Captures 16 kHz mono 16-bit PCM audio from the default Windows microphone via <c>winmm.dll</c>
/// with automatic shared-mode <see cref="WasapiCapture"/> and explicit device-index fallback
/// (or feeds a scripted WAV file when <c>OPENSKYDIVE_VOICE_FILE</c> is set), emitting raw PCM chunks and RMS levels.
/// </summary>
public sealed class MicCapture : IDisposable
{
    const int SampleRate = 16000;
    const int BufferCount = 4;
    const int BufferBytes = 3200; // 100 ms of 16 kHz mono s16le
    const uint CALLBACK_FUNCTION = 0x00030000;
    const uint WIM_DATA = 0x3C0;
    const uint WAVE_MAPPER = unchecked((uint)-1);

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    struct WAVEFORMATEX
    {
        public ushort wFormatTag, nChannels;
        public uint nSamplesPerSec, nAvgBytesPerSec;
        public ushort nBlockAlign, wBitsPerSample, cbSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WAVEHDR
    {
        public nint lpData;
        public uint dwBufferLength, dwBytesRecorded;
        public nint dwUser;
        public uint dwFlags, dwLoops;
        public nint lpNext, reserved;
    }

    delegate void WaveInProc(nint hwi, uint uMsg, nint dwInstance, nint dwParam1, nint dwParam2);

    [DllImport("winmm.dll")] static extern uint waveInGetNumDevs();
    [DllImport("winmm.dll")] static extern uint waveInOpen(out nint phwi, uint uDeviceID, ref WAVEFORMATEX pwfx, WaveInProc dwCallback, nint dwInstance, uint fdwOpen);
    [DllImport("winmm.dll")] static extern uint waveInPrepareHeader(nint hwi, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveInUnprepareHeader(nint hwi, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveInAddBuffer(nint hwi, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveInStart(nint hwi);
    [DllImport("winmm.dll")] static extern uint waveInReset(nint hwi);
    [DllImport("winmm.dll")] static extern uint waveInClose(nint hwi);

    readonly WaveInProc callback;
    readonly List<(nint Header, GCHandle BufferHandle, byte[] Buffer)> buffers = [];
    WasapiCapture? wasapi;
    EchoCapture? echo;
    nint handle;
    volatile bool running;
    Action<byte[]>? onPcm;
    Action<double>? onLevel;
    CancellationTokenSource? scriptedCts;
    static int scriptedTakes; // takes started on the scripted file in this process: only the first one hears it

    /// <summary>What kind of microphone failure the last <see cref="Start"/> hit, for user guidance.</summary>
    public SpeechTrouble LastFailureTrouble { get; private set; } = SpeechTrouble.None;

    public MicCapture() => callback = OnWaveIn;
    internal Action<Action> ScheduleFallback { get; set; } = retry => retry();

    public string? Start(Action<byte[]> onPcm, Action<double> onLevel, string? scriptedWavPath = null)
    {
        Stop();
        LastFailureTrouble = SpeechTrouble.None;
        this.onPcm = onPcm;
        this.onLevel = onLevel;

        if (!string.IsNullOrEmpty(scriptedWavPath) && File.Exists(scriptedWavPath))
        {
            running = true;
            // As on macOS (SpeechInput.swift), later takes hear nothing: a take that ended while a long run worked (about 57 s)
            // used to start the recording again, and the same instruction reached the run a second time (bench/voice-terse
            // mark on Windows, 2026-12-27: a second "已圈出" and a run 40 s longer).
            if (Interlocked.Increment(ref scriptedTakes) > 1) return null;
            scriptedCts = new CancellationTokenSource();
            var ct = scriptedCts.Token;
            new Thread(() => FeedWavFile(scriptedWavPath, ct)) { IsBackground = true, Name = "voice-file" }.Start(); // its own thread, as a microphone has
            return null;
        }

        // Test hook to exercise the WASAPI fallback path directly on machines where winmm works.
        var forceWasapi = Environment.GetEnvironmentVariable("OPENSKYDIVE_MIC_FORCE_WASAPI") == "1";
        // The computer's voice from the speakers must not come back through the microphone (EchoCapture).
        if (!forceWasapi && EchoCapture.Wanted())
        {
            var e = new EchoCapture();
            var echoErr = e.Start(onPcm, onLevel, () => ScheduleFallback(() =>
            {
                if (echo != e) return;
                echo = null;
                StartPlain(forceWasapi);
            }));
            if (echoErr is null) { echo = e; CrashLog.Write("voice: mic with echo cancellation", null); return null; }
            e.Dispose();
            CrashLog.Write($"voice: {echoErr}; plain capture", null);
        }
        return StartPlain(forceWasapi);
    }

    /// <summary>The microphone without echo cancellation: winmm, then WASAPI, then each winmm device.</summary>
    string? StartPlain(bool forceWasapi)
    {
        var onPcm = this.onPcm!;
        var onLevel = this.onLevel!;
        uint winmmErr = 0;
        var winmmStep = "open";
        if (!forceWasapi)
        {
            if (TryStartWinmm(WAVE_MAPPER, out winmmErr, out winmmStep)) return null;
            CrashLog.Write($"voice: winmm WAVE_MAPPER {winmmStep} failed (err={winmmErr}/0x{winmmErr:X}); trying WASAPI", null);
        }

        var w = new WasapiCapture();
        var wasapiErr = w.Start(onPcm, onLevel);
        if (wasapiErr is null)
        {
            wasapi = w;
            if (!forceWasapi) CrashLog.Write($"voice: mic fallback to WASAPI succeeded after winmm {winmmStep} error {winmmErr}", null);
            return null;
        }
        var accessDenied = w.AccessDenied;
        w.Dispose();

        // Final fallback: try explicit winmm capture device indices 0..N-1 in case WAVE_MAPPER alone failed.
        var devCount = 0u;
        if (!forceWasapi)
        {
            try { devCount = waveInGetNumDevs(); } catch { }
            for (uint i = 0; i < devCount; i++)
            {
                if (TryStartWinmm(i, out _, out _))
                {
                    CrashLog.Write($"voice: mic fallback to winmm device #{i} succeeded after WAVE_MAPPER error {winmmErr} and {wasapiErr}", null);
                    return null;
                }
            }
        }

        LastFailureTrouble = accessDenied ? SpeechTrouble.MicDenied : SpeechTrouble.NoMic;
        var detail = forceWasapi
            ? wasapiErr
            : $"winmm {winmmStep} error {winmmErr} (devs={devCount}); {wasapiErr}";
        CrashLog.Write($"voice: mic capture failed ({LastFailureTrouble}): {detail}", null);
        return detail;
    }

    bool TryStartWinmm(uint deviceId, out uint err, out string step)
    {
        var fmt = new WAVEFORMATEX
        {
            wFormatTag = 1, // PCM
            nChannels = 1,
            nSamplesPerSec = SampleRate,
            wBitsPerSample = 16,
            nBlockAlign = 2,
            nAvgBytesPerSec = SampleRate * 2,
            cbSize = 0,
        };
        err = waveInOpen(out handle, deviceId, ref fmt, callback, 0, CALLBACK_FUNCTION);
        if (err != 0) { step = "open"; return false; }

        var hdrSize = (uint)Marshal.SizeOf<WAVEHDR>();
        for (var i = 0; i < BufferCount; i++)
        {
            var buf = new byte[BufferBytes];
            var pin = GCHandle.Alloc(buf, GCHandleType.Pinned);
            var hdrPtr = Marshal.AllocHGlobal((int)hdrSize);
            Marshal.StructureToPtr(new WAVEHDR { lpData = pin.AddrOfPinnedObject(), dwBufferLength = BufferBytes }, hdrPtr, false);
            err = waveInPrepareHeader(handle, hdrPtr, hdrSize);
            if (err != 0) { Marshal.FreeHGlobal(hdrPtr); pin.Free(); StopWinmm(); step = "prepare"; return false; }
            err = waveInAddBuffer(handle, hdrPtr, hdrSize);
            if (err != 0) { buffers.Add((hdrPtr, pin, buf)); StopWinmm(); step = "addBuffer"; return false; }
            buffers.Add((hdrPtr, pin, buf));
        }

        running = true;
        err = waveInStart(handle);
        if (err != 0) { StopWinmm(); step = "start"; return false; }
        step = "ok";
        return true;
    }

    void OnWaveIn(nint hwi, uint uMsg, nint dwInstance, nint dwParam1, nint dwParam2)
    {
        if (uMsg != WIM_DATA || !running) return;
        var hdr = Marshal.PtrToStructure<WAVEHDR>(dwParam1);
        if (hdr.dwBytesRecorded > 0)
        {
            var chunk = new byte[hdr.dwBytesRecorded];
            Marshal.Copy(hdr.lpData, chunk, 0, chunk.Length);
            onPcm?.Invoke(chunk);
            onLevel?.Invoke(ComputeRms(chunk));
        }
        if (running) waveInAddBuffer(hwi, dwParam1, (uint)Marshal.SizeOf<WAVEHDR>());
    }

    void FeedWavFile(string path, CancellationToken ct)
    {
        try
        {
            var raw = File.ReadAllBytes(path);
            var offset = raw.Length > 44 && raw[0] == 'R' && raw[1] == 'I' ? 44 : 0;
            while (offset < raw.Length && !ct.IsCancellationRequested)
            {
                var len = Math.Min(BufferBytes, raw.Length - offset);
                var chunk = new byte[len];
                Buffer.BlockCopy(raw, offset, chunk, 0, len);
                onPcm?.Invoke(chunk);
                onLevel?.Invoke(ComputeRms(chunk));
                offset += len;
                Thread.Sleep(100);
            }
            var silence = new byte[BufferBytes];
            for (var i = 0; i < 20 && !ct.IsCancellationRequested; i++)
            {
                onPcm?.Invoke(silence);
                onLevel?.Invoke(0.12);
                Thread.Sleep(100);
            }
        }
        catch { }
    }

    public static double ComputeRms(byte[] pcm16)
    {
        if (pcm16.Length < 2) return 0.12;
        double sum = 0;
        var count = pcm16.Length / 2;
        for (var i = 0; i < count; i++)
        {
            short sample = (short)(pcm16[i * 2] | (pcm16[i * 2 + 1] << 8));
            double norm = sample / 32768.0;
            sum += norm * norm;
        }
        var rms = Math.Sqrt(sum / count);
        return Math.Clamp(rms * 12.0, 0.12, 1.0);
    }

    public void Stop()
    {
        running = false;
        scriptedCts?.Cancel();
        scriptedCts = null;
        wasapi?.Dispose();
        wasapi = null;
        echo?.Dispose();
        echo = null;
        StopWinmm();
        onPcm = null;
        onLevel = null;
    }

    void StopWinmm()
    {
        running = false;
        if (handle == 0) return;
        var h = handle;
        handle = 0;
        waveInReset(h);
        var hdrSize = (uint)Marshal.SizeOf<WAVEHDR>();
        foreach (var (hdrPtr, pin, _) in buffers)
        {
            waveInUnprepareHeader(h, hdrPtr, hdrSize);
            Marshal.FreeHGlobal(hdrPtr);
            if (pin.IsAllocated) pin.Free();
        }
        buffers.Clear();
        waveInClose(h);
    }

    public void Dispose() => Stop();
}
