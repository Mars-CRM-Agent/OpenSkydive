using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Spoken feedback for the command bar: the live-video planner's own voice (founder 2026-12-22: "语音用 Gemini API，只有
/// 流式视频模型开启才有语音，而不是本地语音合成声音"), as SpeechOutput.swift on macOS. Gemini Live, Mars-Live and Doubao
/// Seed-Realtime answer in audio; the service passes it on as <c>voice</c> events (src/agent/voiceout.js) and this class
/// plays them, PCM16 mono chunks queued in order on one <c>winmm</c> wave-out device. Nothing is synthesized on this PC,
/// and a screenshot-mode planner sends no voice. <see cref="BargeIn"/> stops it when a partial take holds words this
/// voice did not say, and the rest of that generation is dropped; <see cref="RecentLines"/> (the model's transcription)
/// goes with each take to POST /agent/intent, which leaves out a take that is only the echo (src/agent/voicecmd.js).
/// OPENSKYDIVE_SPEECH_LOG=&lt;file&gt; appends what is played and when it stops; OPENSKYDIVE_VOICE_DEVICE=&lt;part of a
/// playback device name&gt; plays on that device instead of the default (a recording takes it from a virtual cable).
/// </summary>
public sealed class SpeechOutput : IDisposable
{
    public static SpeechOutput Shared { get; } = new();

    static readonly TimeSpan EchoWindow = TimeSpan.FromSeconds(5);
    const uint WAVE_MAPPER = unchecked((uint)-1);
    const uint CALLBACK_NULL = 0, WHDR_DONE = 1;

    [StructLayout(LayoutKind.Sequential)]
    struct WAVEFORMATEX { public ushort wFormatTag, nChannels; public uint nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }

    [StructLayout(LayoutKind.Sequential)]
    struct WAVEHDR { public nint lpData; public uint dwBufferLength, dwBytesRecorded; public nint dwUser; public uint dwFlags, dwLoops; public nint lpNext, reserved; }

    [DllImport("winmm.dll")] static extern uint waveOutOpen(out nint phwo, uint uDeviceID, ref WAVEFORMATEX pwfx, nint dwCallback, nint dwInstance, uint fdwOpen);
    [DllImport("winmm.dll")] static extern uint waveOutPrepareHeader(nint hwo, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveOutUnprepareHeader(nint hwo, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveOutWrite(nint hwo, nint pwh, uint cbwh);
    [DllImport("winmm.dll")] static extern uint waveOutReset(nint hwo);
    [DllImport("winmm.dll")] static extern uint waveOutClose(nint hwo);
    [DllImport("winmm.dll")] static extern uint waveOutGetNumDevs();
    [DllImport("winmm.dll")] static extern uint waveOutSetVolume(nint hwo, uint dwVolume);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)] static extern uint waveOutGetDevCapsW(nint uDeviceID, ref WAVEOUTCAPS pwoc, uint cbwoc);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WAVEOUTCAPS { public ushort wMid, wPid; public uint vDriverVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szPname; public uint dwFormats; public ushort wChannels, wReserved1; public uint dwSupport; }

    readonly object gate = new();
    readonly string? logPath = Environment.GetEnvironmentVariable("OPENSKYDIVE_SPEECH_LOG");
    readonly List<(nint Header, GCHandle Data)> queued = [];
    readonly HashSet<string> cut = [];
    readonly List<(string Key, string Text, DateTime? End)> recent = [];
    nint device;
    int rate;
    string? current;
    Timer? poll;

    public bool IsSpeaking { get { lock (gate) return queued.Count > 0; } }

    /// <summary>When the voice last became audible and last fell silent (<see cref="QuietMs"/>).</summary>
    DateTime? audibleAt, quietAt;

    /// <summary>How long the voice had been silent at <paramref name="onset"/> (when the sound of a take's last words began),
    /// in ms: 0 when it was playing then or has played since, null when it has not played lately. Sent with the take as
    /// voice_quiet_ms: a short reply said after the voice stopped is the user's even in the voice's words (src/agent/echo-reply.js).</summary>
    public int? QuietMs(DateTime onset)
    {
        lock (gate)
        {
            if (audibleAt is not { } a || (DateTime.UtcNow - a).TotalSeconds >= 60) return null;
            if (queued.Count > 0 || quietAt is not { } q || a > onset || onset == DateTime.MinValue) return 0;
            return Math.Max(0, (int)(onset - q).TotalMilliseconds);
        }
    }

    /// <summary>A chunk of the planner's voice: PCM16 LE mono at <paramref name="sampleRate"/>.</summary>
    public void Play(byte[] pcm, int sampleRate, string key)
    {
        if (pcm.Length < 2) return;
        lock (gate)
        {
            if (cut.Contains(key) || !Open(sampleRate)) return;
            if (current != key) { current = key; Log($"speak {key}"); }
            var first = queued.Count == 0;
            var data = GCHandle.Alloc(pcm, GCHandleType.Pinned);
            var size = (uint)Marshal.SizeOf<WAVEHDR>();
            var header = Marshal.AllocHGlobal((int)size);
            Marshal.StructureToPtr(new WAVEHDR { lpData = data.AddrOfPinnedObject(), dwBufferLength = (uint)pcm.Length }, header, false);
            if (waveOutPrepareHeader(device, header, size) != 0 || waveOutWrite(device, header, size) != 0)
            {
                waveOutUnprepareHeader(device, header, size);
                Marshal.FreeHGlobal(header);
                data.Free();
                return;
            }
            queued.Add((header, data));
            poll ??= new Timer(_ => Reap(), null, 50, 50);
            if (first) { audibleAt = DateTime.UtcNow; Log($"audible {key}"); } // the e2e logs measure latency from the event to here
        }
    }

    /// <summary>What a generation says, as its transcription arrives: the echo filter's words.</summary>
    public void Words(string text, string key)
    {
        lock (gate)
        {
            if (cut.Contains(key)) return;
            var i = recent.FindLastIndex(r => r.Key == key);
            if (i >= 0) { recent[i] = (key, recent[i].Text + text, null); return; }
            recent.Add((key, text, null));
            if (recent.Count > 6) recent.RemoveRange(0, recent.Count - 6);
        }
    }

    /// <summary>The service says the generation was interrupted or cancelled: drop what is left of it.</summary>
    public void Flush(string key, string reason)
    {
        lock (gate)
        {
            cut.Add(key);
            if (current == key) StopLocked($"flush {reason}");
        }
    }

    public void Stop(string reason = "stop") { lock (gate) StopLocked(reason); }

    /// <summary>Loudness of this voice, 0.1 to 1 (AppPrefs.VoiceVolume), on the open device and the next one.</summary>
    public void SetVolume(double volume) { lock (gate) { this.volume = Math.Clamp(volume, 0, 1); SetVolumeLocked(); } }

    double volume = OpenSkydive.Win.Shell.AppPrefs.Shared.VoiceVolume;

    void SetVolumeLocked()
    {
        if (device == 0) return;
        var level = (uint)Math.Round(volume * 0xFFFF);
        waveOutSetVolume(device, level | (level << 16));
    }

    void StopLocked(string reason)
    {
        if (current is not null) cut.Add(current);
        if (cut.Count > 50) cut.Clear();
        if (queued.Count == 0) return;
        waveOutReset(device); // marks every queued buffer done
        Reap();
        Ended();
        Log($"stop {reason}");
    }

    /// <summary>What was said within the last few seconds (or is being said), for the intent check's echo filter.</summary>
    public IReadOnlyList<string> RecentLines
    {
        get
        {
            lock (gate)
            {
                var now = DateTime.UtcNow;
                return recent.Where(r => r.End is null || now - r.End.Value < EchoWindow).Select(r => r.Text).ToList();
            }
        }
    }

    /// <summary>The user talks over the voice: a partial take with at least two words (CJK characters) of its own stops
    /// it. Echo of the voice itself never does.</summary>
    public bool BargeIn(string partial)
    {
        if (!IsSpeaking) return false;
        if (EchoWords.Own(partial, RecentLines).Count < 2) return false; // echo, misheard numerals included
        Stop($"barge-in {partial}");
        return true;
    }

    bool Open(int sampleRate)
    {
        if (device != 0 && rate == sampleRate) return true;
        if (device != 0) { waveOutReset(device); Reap(); waveOutClose(device); device = 0; }
        var fmt = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = (uint)sampleRate, wBitsPerSample = 16, nBlockAlign = 2, nAvgBytesPerSec = (uint)sampleRate * 2 };
        if (waveOutOpen(out device, Device(), ref fmt, 0, 0, CALLBACK_NULL) != 0) { device = 0; Log("wave-out failed"); return false; }
        rate = sampleRate;
        SetVolumeLocked();
        return true;
    }

    // The default playback device, or the first whose name holds OPENSKYDIVE_VOICE_DEVICE (names are cut at 31 characters).
    static uint Device()
    {
        var want = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_DEVICE");
        if (string.IsNullOrEmpty(want)) return WAVE_MAPPER;
        for (uint i = 0; i < waveOutGetNumDevs(); i++)
        {
            var caps = new WAVEOUTCAPS();
            if (waveOutGetDevCapsW((nint)i, ref caps, (uint)Marshal.SizeOf<WAVEOUTCAPS>()) == 0 && caps.szPname.Contains(want, StringComparison.OrdinalIgnoreCase)) return i;
        }
        return WAVE_MAPPER;
    }

    // Buffers the device finished are released, in order; the last one ends the line.
    void Reap()
    {
        lock (gate)
        {
            var size = (uint)Marshal.SizeOf<WAVEHDR>();
            while (queued.Count > 0)
            {
                var (header, data) = queued[0];
                if ((Marshal.PtrToStructure<WAVEHDR>(header).dwFlags & WHDR_DONE) == 0) break;
                waveOutUnprepareHeader(device, header, size);
                Marshal.FreeHGlobal(header);
                data.Free();
                queued.RemoveAt(0);
                if (queued.Count == 0) { Ended(); Log($"done {current ?? "-"}"); }
            }
            if (queued.Count == 0) { poll?.Dispose(); poll = null; }
        }
    }

    void Ended()
    {
        quietAt = DateTime.UtcNow;
        for (var i = 0; i < recent.Count; i++) if (recent[i].End is null) recent[i] = (recent[i].Key, recent[i].Text, DateTime.UtcNow);
    }

    /// <summary>A decision about speech (skipped, a take heard, a verdict), in the same log for scripted checks.</summary>
    public void Note(string line) { lock (gate) Log(line); }

    void Log(string line)
    {
        if (string.IsNullOrEmpty(logPath)) return;
        try { File.AppendAllText(logPath, $"{DateTime.UtcNow:O} {line}\n"); }
        catch { }
    }

    public void Dispose()
    {
        lock (gate)
        {
            StopLocked("dispose");
            if (device != 0) { waveOutClose(device); device = 0; }
        }
    }
}
