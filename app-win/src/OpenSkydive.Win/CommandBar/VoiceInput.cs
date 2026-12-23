using OpenSkydive.Win.Shell;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

/// <summary>
/// One voice input session with the engine picked in the command bar's Voice capsule or Settings &gt; Voice
/// (<see cref="AppPrefs.SpeechEngine"/>: "windows", "doubao", "mars" or "local:&lt;id&gt;"), as the macOS HUDModel+Voice.swift:
/// a local model when it is picked and installed, Doubao when it is picked and has an App ID and Access Token, Mars Voice
/// when it is picked and the account includes it (<see cref="MarsVoice"/>), otherwise Windows speech recognition.
/// Doubao, Mars Voice and local models only need the microphone.
/// </summary>
public sealed class VoiceInput : IDisposable
{
    readonly DispatcherQueue dispatcher;
    readonly MicCapture mic = new();
    WindowsSpeechAsr? winAsr;
    SapiSpeechAsr? sapiAsr;
    DoubaoAsr? doubaoAsr;
    LocalAsr? localAsr;
    LiveAudio? liveAudio; // voice-direct (LiveAudio.cs): the audio goes straight to a realtime run
    /// <summary>Voice-direct only: the run the service started for this take (the bar follows it).</summary>
    public Action<string>? OnDirectStarted { get; set; }
    /// <summary>This take streams to a realtime run: its text is a subtitle only, never sent or acted on early.</summary>
    public bool Direct { get; private set; }
    DispatcherQueueTimer? silenceTimer;
    DispatcherQueueTimer? finalTimer;
    Action<string?, string?>? onEnd;
    string latest = "";
    DateTime lastChange = DateTime.UtcNow;
    DateTime lastActivity = DateTime.UtcNow;
    /// <summary>UTC ticks of the last microphone chunk for Doubao, Mars Voice and local models; 0 when none is
    /// watched (Windows speech, a scripted take). A take whose microphone sends nothing for 3 s (a headset unplugged,
    /// a device winmm stopped serving) ends with an error, which closes its socket instead of leaving it open with
    /// no audio; voice mode then starts the next take on a fresh capture.</summary>
    long lastPcm;
    bool streamingUtterances;
    bool finishing;
    bool userCanceled;
    /// <summary>Voice mode: utterances are joined until the speaker pauses (issue #49), then sent through <see cref="sendJoined"/>.</summary>
    readonly UtteranceJoiner joiner = new();
    readonly SilentSpeechWatch silentWatch = new();
    Action<string> sendJoined = _ => { };
    Action<double>? onNoWords;
    string activeLang = "";
    int generation;

    string activeEngineLabel = "";

    /// <summary>What the bar shows while this take listens; <see cref="EngineLabelChanged"/> follows a change.</summary>
    public string ActiveEngineLabel
    {
        get => activeEngineLabel;
        private set { if (activeEngineLabel == value) return; activeEngineLabel = value; EngineLabelChanged?.Invoke(); }
    }

    /// <summary>The label changed after <see cref="Start"/> returned, e.g. when Windows speech fell back to a local model.</summary>
    public event Action? EngineLabelChanged;

    /// <summary>Why the last take could not start, when the user has a setting to change; else None.</summary>
    public SpeechTrouble Trouble { get; private set; }

    public VoiceInput(DispatcherQueue dispatcher) => this.dispatcher = dispatcher;

    /// <summary>The engine a take uses now: (kind, local model id or language tag, Doubao credentials).</summary>
    public static (string Kind, string Arg, DoubaoAsr.Credentials? Creds) Resolve(AppPrefs prefs)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id)
        {
            var store = LocalVoiceModels.Shared;
            if (store.List is null || store.Model(id)?.Installed == true) return ("local", id, null);
        }
        if (prefs.SpeechEngine == "doubao" && DoubaoToken.Credentials(prefs.DoubaoAppId) is { } creds)
            return ("doubao", "", creds);
        // Mars Voice while the account includes it; signed out or after the plan, Windows speech below.
        if (prefs.SpeechEngine == MarsVoice.Engine && MarsVoice.Available)
            return (MarsVoice.Engine, SpeechLanguages.Resolve(prefs.SpeechLanguage), null);
        return ("windows", SpeechLanguages.Resolve(prefs.SpeechLanguage), null);
    }

    /// <summary>
    /// The name of the engine picked in the menu when <see cref="Resolve"/> left it for Windows speech (Doubao without an
    /// App ID and Access Token, Mars Voice signed out or past the plan, a local model not installed), else null.
    /// </summary>
    static string? Unready(AppPrefs prefs)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id) return LocalVoiceModels.Shared.Model(id)?.DisplayName ?? id;
        return prefs.SpeechEngine switch
        {
            "doubao" => Loc.T("Voice_DoubaoName"),
            MarsVoice.Engine => Loc.T("Voice_MarsName"),
            _ => null,
        };
    }

    public async void Start(
        string serviceUrl,
        bool continuous,
        Action<string> onPartial,
        Action<string> onUtterance,
        Action<double> onLevel,
        Action<string?, string?> onEnd)
    {
        Stop();
        this.onEnd = onEnd;
        latest = "";
        streamingUtterances = continuous;
        finishing = false;
        userCanceled = false;
        lastChange = lastActivity = DateTime.UtcNow;
        joiner.Reset(AppPrefs.Shared.VoicePause);
        silentWatch.Reset(enabled: false);
        onNoWords = null;
        activeLang = "";
        var take = ++generation;
        Trouble = SpeechTrouble.None;
        Interlocked.Exchange(ref lastPcm, 0);
        var scripted = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_FILE");
        var (kind, arg, creds) = Resolve(AppPrefs.Shared);
        Direct = LiveAudio.Enabled();

        var via = kind == "local" ? "local:" + arg : kind;

        void OnMain(Action body) => dispatcher.TryEnqueue(() => { if (take == generation) body(); });
        sendJoined = text => { if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: sent \"{text}\"", null); onPartial(""); onUtterance(text); };
        void Level(double lvl) => OnMain(() => { joiner.Hear(lvl); silentWatch.Hear(lvl, DateTime.UtcNow); onLevel(lvl); });
        void Partial(string p) => OnMain(() => { if (p.Length > 0) silentWatch.NoteWords(); latest = continuous ? joiner.Partial(p) : p; lastChange = lastActivity = DateTime.UtcNow; onPartial(latest); });
        void Utterance(string u) => OnMain(() =>
        {
            if (u.Length > 0) silentWatch.NoteWords();
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{u}\" ({via})", null);
            lastActivity = DateTime.UtcNow;
            if (continuous) { latest = joiner.Commit(u); lastChange = DateTime.UtcNow; onPartial(latest); } else { latest = ""; onPartial(""); onUtterance(u); }
        });

        // Local models, Mars Voice and Doubao stream the microphone themselves.
        void Stream(string engine, string language, string label)
        {
            silentWatch.Reset(enabled: false);
            onNoWords = null;
            ActiveEngineLabel = label;
            if (kind == "windows" && engine != "direct") CrashLog.Write($"voice: Windows speech fell back to {engine}", null);
            via = engine == "doubao" || engine == MarsVoice.Engine ? engine : "local:" + engine;
            Action<byte[]> feed;
            if (engine == "direct")
            {
                // Subtitles only: never `latest`, so the take ends with no text to send (it already runs).
                liveAudio = new LiveAudio(serviceUrl, sub => OnMain(() => { lastActivity = DateTime.UtcNow; onPartial(sub); }),
                    id => OnMain(() => OnDirectStarted?.Invoke(id)), () => OnMain(() => End(null)), err => OnMain(() => End(err)));
                feed = pcm => liveAudio?.AppendPcm(pcm);
            }
            else if (engine == "doubao")
            {
                doubaoAsr = new DoubaoAsr(creds!, Hotwords(AppPrefs.Shared.Vocabulary), Partial, Utterance,
                    () => OnMain(() => End(null)), err => OnMain(() => End(err)));
                feed = pcm => doubaoAsr?.AppendPcm(pcm);
            }
            else
            {
                var mars = engine == MarsVoice.Engine;
                var query = mars ? new Dictionary<string, string> { ["locale"] = language, ["phrases"] = string.Join(",", Hotwords(AppPrefs.Shared.Vocabulary)),
                    ["fallback"] = AppPrefs.Shared.VoiceFallback ? "auto" : "off" }
                    // A local model that takes a word list (Qwen3-ASR) hears the vocabulary too.
                    : new Dictionary<string, string> { ["phrases"] = string.Join(",", Hotwords(AppPrefs.Shared.Vocabulary)) };
                localAsr = new LocalAsr(serviceUrl, engine, Partial, Utterance, () => OnMain(() => End(null)),
                    err => OnMain(() => End(err)), query, mars ? Loc.T("Voice_MarsName") : null,
                    model => OnMain(() => ActiveEngineLabel = Loc.Format("Voice_ListeningFallback", LocalVoiceModels.Shared.Model(model)?.DisplayName ?? model)));
                feed = pcm => localAsr?.AppendPcm(pcm);
            }
            // The microphone watchdog: armed now, so a capture that never delivers is caught too.
            var watched = string.IsNullOrEmpty(scripted);
            if (watched) Interlocked.Exchange(ref lastPcm, DateTime.UtcNow.Ticks);
            var inner = feed;
            feed = pcm => { if (watched) Interlocked.Exchange(ref lastPcm, DateTime.UtcNow.Ticks); inner(pcm); };
            var micErr = mic.Start(feed, Level, scripted);
            if (micErr is not null) { Trouble = SpeechTrouble.NoMic; End(SpeechTroubles.Guide(SpeechTrouble.NoMic, "", micErr)); return; }
            if (engine != "direct") StartSilenceTimer(); // a direct take is heard by the realtime run, never sent at a pause
        }

        // Every engine records the microphone. With microphone access off, Windows hands out silence without an error,
        // so a take would listen forever and hear nothing: say what to turn on instead.
        if (string.IsNullOrEmpty(scripted) && SpeechTroubles.Microphone() is not SpeechTrouble.None and var micTrouble)
        {
            CrashLog.Write($"voice: microphone unusable ({micTrouble})", null);
            Trouble = micTrouble;
            End(SpeechTroubles.Guide(micTrouble, "", null));
            return;
        }

        if (Direct) { Stream("direct", "", Loc.T("Voice_Listening")); return; }
        if (kind == "local") { Stream(arg, "", Loc.Format("Voice_ListeningLocal", LocalVoiceModels.Shared.Model(arg)?.DisplayName ?? arg)); return; }
        if (kind == MarsVoice.Engine) { Stream(MarsVoice.Engine, arg, Loc.T("Voice_ListeningMars")); return; }
        if (kind == "doubao" && creds is not null) { Stream("doubao", "", Loc.T("Voice_ListeningDoubao")); return; }

        // The menu still ticks the picked engine: say that this take falls back to Windows speech, and why.
        ActiveEngineLabel = Unready(AppPrefs.Shared) is { } picked
            ? Loc.Format("Voice_FallbackWindows", picked, SpeechLanguages.Name(arg))
            : Loc.Format("Voice_ListeningIn", SpeechLanguages.Name(arg));
        activeLang = arg;
        // A lightweight mic RMS meter alongside Windows speech keeps the waveform live.
        _ = mic.Start(_ => { }, Level, scripted);
        void HandleNoWords(double elapsed)
        {
            silentWatch.Reset(enabled: false);
            onNoWords = null;
            silenceTimer?.Stop(); silenceTimer = null;
            mic.Stop();
            winAsr?.Dispose(); winAsr = null;
            sapiAsr?.Dispose(); sapiAsr = null;
            // Fall back only to an installed local model; never upload speech to the cloud or auto-download (issue #136).
            if (InstalledModel() is { } model)
            {
                CrashLog.Write($"voice: Windows speech produced no words after {elapsed:0.0} s; falling back to local:{model.Id}", null);
                Stream(model.Id, "", Loc.Format("Voice_WindowsNoWordsFallbackLocal", model.DisplayName));
                return;
            }
            CrashLog.Write($"voice: Windows speech produced no words after {elapsed:0.0} s; no local model installed", null);
            Trouble = SpeechTrouble.NoWords;
            End(SpeechTroubles.Guide(SpeechTrouble.NoWords, SpeechLanguages.Name(arg), null));
        }
        void Heard(string utt) => OnMain(() =>
        {
            if (utt.Length > 0) silentWatch.NoteWords();
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{utt}\" (windows{(sapiAsr is null ? "" : ":offline")} {arg})", null);
            lastActivity = DateTime.UtcNow;
            if (continuous) { latest = joiner.Commit(utt); lastChange = DateTime.UtcNow; onPartial(latest); }
            else { latest = utt; lastChange = DateTime.UtcNow; onPartial(utt); }
        });
        void Finished() => OnMain(() => End(null));
        void Failed(string msg) => OnMain(() => End(msg));

        string? err = null;
        var trouble = SpeechTrouble.None;
        // Scripted test hook for simulating a started-but-silent WindowsSpeechAsr on machines without Online Speech enabled.
        if (!string.IsNullOrEmpty(scripted) && Environment.GetEnvironmentVariable("OPENSKYDIVE_TEST_SILENT_WIN_ASR") == "1")
        {
            CrashLog.Write("voice: injected silent WindowsSpeechAsr take (OPENSKYDIVE_TEST_SILENT_WIN_ASR=1)", null);
            silentWatch.Reset(enabled: true);
            onNoWords = HandleNoWords;
            StartSilenceTimer();
            return;
        }
        if (WindowsSpeechAsr.IsLanguageSupported(arg))
        {
            var asr = new WindowsSpeechAsr();
            winAsr = asr;
            err = await asr.StartAsync(arg, Partial, Heard, Finished, Failed);
            if (take != generation || !ReferenceEquals(winAsr, asr)) { asr.Dispose(); return; }
            if (err is null)
            {
                if (finishing) _ = asr.FinishAsync();
                else { silentWatch.Reset(enabled: true); onNoWords = HandleNoWords; StartSilenceTimer(); }
                return;
            }
            trouble = asr.Trouble;
            winAsr = null;
            asr.Dispose();
        }
        // Online speech recognition is off, no dictation pack serves the language or the recognizer refused to start.
        // A local model the user installed, or Mars Voice on the account, hears far better than the offline desktop
        // recognizer (SAPI), and needs nothing from Windows speech.
        if (trouble != SpeechTrouble.None && Fallback()) return;
        if (SapiSpeechAsr.Find(arg) is not null)
        {
            var sapi = new SapiSpeechAsr();
            sapiAsr = sapi;
            var sapiErr = sapi.Start(arg, scripted, Partial, Heard, Finished, Failed);
            if (sapiErr is null)
            {
                ActiveEngineLabel = Loc.Format("Voice_ListeningOffline", SpeechLanguages.Name(arg));
                if (finishing) sapi.Finish();
                else { silentWatch.Reset(enabled: true); onNoWords = HandleNoWords; StartSilenceTimer(); }
                return;
            }
            trouble = SpeechTroubles.Worst(trouble, sapi.Trouble);
            err ??= sapiErr;
            sapiAsr = null;
            sapi.Dispose();
        }
        else trouble = SpeechTroubles.Worst(trouble, SpeechTrouble.NoRecognizer);
        if (Fallback()) return;
        var guide = SpeechTroubles.Guide(trouble, SpeechLanguages.Name(arg), err);
        CrashLog.Write($"voice: no recognizer started ({trouble}): {err}", null);
        Trouble = trouble;
        End(guide);

        bool Fallback()
        {
            // A local model or Mars Voice cannot hear either when the microphone itself is the problem.
            if (trouble is SpeechTrouble.MicDenied or SpeechTrouble.NoMic) return false;
            if (InstalledModel() is { } model) { Stream(model.Id, "", Loc.Format("Voice_WindowsFallbackLocal", model.DisplayName)); return true; }
            if (MarsVoice.Available) { Stream(MarsVoice.Engine, arg, Loc.T("Voice_WindowsFallbackMars")); return true; }
            return false;
        }
    }

    /// <summary>The installed local model to use when Windows speech cannot start: the recommended one first.</summary>
    static LocalVoiceModel? InstalledModel() =>
        LocalVoiceModels.Shared.Installed.OrderByDescending(m => m.Recommended).FirstOrDefault();

    /// <summary>Vocabulary terms for Doubao's hotwords and Mars Voice's phrases: "heard =&gt; meant" contributes what is meant.</summary>
    static string[] Hotwords(string vocabulary) => Vocabulary.Terms(vocabulary);

    void StartSilenceTimer()
    {
        silenceTimer = dispatcher.CreateTimer();
        silenceTimer.Interval = TimeSpan.FromMilliseconds(200);
        silenceTimer.Tick += (_, _) =>
        {
            var now = DateTime.UtcNow;
            var pcm = Interlocked.Read(ref lastPcm);
            if (pcm != 0 && (now - new DateTime(pcm, DateTimeKind.Utc)).TotalSeconds > 3)
                End(Loc.T("Voice_MicStopped"));
            else if (onNoWords is { } noWords && silentWatch.Due(now, out var elapsed))
                noWords(elapsed);
            else if (string.IsNullOrEmpty(latest) && (now - lastActivity).TotalSeconds > 45)
                FinishNow();
            else if (!streamingUtterances && !string.IsNullOrEmpty(latest) && (now - lastChange).TotalSeconds > 1.6)
                FinishNow();
            else if (streamingUtterances && joiner.Due(now, out var quiet))
            { CrashLog.Write($"voice: pause of {quiet:0.00} s, sending the joined take", null); latest = ""; sendJoined(joiner.Take()); }
        };
        silenceTimer.Start();
    }

    public void FinishNow()
    {
        if (finalTimer is not null) return;
        finishing = true;
        silenceTimer?.Stop();
        mic.Stop();
        doubaoAsr?.Finish();
        localAsr?.Finish();
        liveAudio?.Finish();
        if (winAsr is not null) _ = winAsr.FinishAsync();
        sapiAsr?.Finish();
        finalTimer = dispatcher.CreateTimer();
        finalTimer.Interval = TimeSpan.FromSeconds(4); finalTimer.IsRepeating = false;
        finalTimer.Tick += (_, _) => End(null);
        finalTimer.Start();
    }

    public void Stop() { userCanceled = true; onEnd = null; End(null); }

    void End(string? error)
    {
        Interlocked.Exchange(ref lastPcm, 0);
        var wasFinishing = finishing;
        var wasCanceled = userCanceled;
        finishing = false;
        userCanceled = false;
        silenceTimer?.Stop(); silenceTimer = null;
        finalTimer?.Stop(); finalTimer = null;
        mic.Stop();
        doubaoAsr?.Dispose(); doubaoAsr = null;
        localAsr?.Dispose(); localAsr = null;
        liveAudio?.Dispose(); liveAudio = null;
        winAsr?.Dispose(); winAsr = null;
        sapiAsr?.Dispose(); sapiAsr = null;
        var hadSilentSpeech = error is null && !wasCanceled && wasFinishing && !streamingUtterances && silentWatch.HadSpeech(DateTime.UtcNow) && string.IsNullOrEmpty(latest);
        silentWatch.Reset(enabled: false);
        onNoWords = null;
        var cb = onEnd; onEnd = null;
        if (cb is not null && hadSilentSpeech)
        {
            CrashLog.Write("voice: Windows speech ended with no words after speech-level audio", null);
            Trouble = SpeechTrouble.NoWords;
            error = SpeechTroubles.Guide(SpeechTrouble.NoWords, SpeechLanguages.Name(activeLang), null);
        }
        cb?.Invoke(error is null ? (streamingUtterances ? joiner.Take() : latest) : null, error);
    }

    public void Dispose() => Stop();
}
