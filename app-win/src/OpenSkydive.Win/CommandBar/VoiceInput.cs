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
public sealed partial class VoiceInput : IDisposable
{
    readonly DispatcherQueue dispatcher;
    readonly MicSession mic = new();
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

    /// <summary>When the sound of the words heard last began (UtteranceJoiner.Burst).</summary>
    public DateTime SoundOnset => joiner.WordsOnset;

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
        var take = generation; // Stop() above advances the take before any work is queued.
        double chunkSeconds = 0.1; // Private to this take, even if a previous device is closing.
        ActiveEngineLabel = "";
        Trouble = SpeechTrouble.None;
        Interlocked.Exchange(ref lastPcm, 0);
        var scripted = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_FILE");
        Direct = LiveAudio.Enabled(); // before the first await: the bar reads it as soon as Start returns
        var input = SpeechLanguages.InputLanguage();
        var (kind, arg, creds) = await Task.Run(() => Resolve(AppPrefs.Shared, input));
        if (take != generation) return;
        if (finishing) { End(null); return; }

        var via = kind == "local" ? "local:" + arg : kind;

        void OnMain(Action body) => dispatcher.TryEnqueue(() => { if (take == generation) body(); });
        sendJoined = text => { if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: sent \"{text}\"", null); onPartial(""); onUtterance(text); };
        void Level(double lvl) { var queued = VoiceTrace.Ms; var secs = chunkSeconds; OnMain(() => { if (VoiceTrace.On && VoiceTrace.Ms - queued > 150) VoiceTrace.Write($"level late {VoiceTrace.Ms - queued}ms"); joiner.Hear(lvl, secs); silentWatch.Hear(lvl, DateTime.UtcNow); onLevel(lvl); }); }
        void ReportPartial(string p) { if (p.Length > 0) silentWatch.NoteWords(); latest = continuous ? joiner.Partial(p) : p; lastChange = lastActivity = DateTime.UtcNow; onPartial(latest); }
        void Partial(string p) => OnMain(() => ReportPartial(p));
        void Utterance(string u) => OnMain(() =>
        {
            if (u.Length > 0) silentWatch.NoteWords();
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{u}\" ({via})", null);
            lastActivity = DateTime.UtcNow;
            if (continuous) { latest = joiner.Commit(u); lastChange = DateTime.UtcNow; onPartial(latest); } else { latest = ""; onPartial(""); onUtterance(u); }
        });

        // Local models, Mars Voice and Doubao stream the microphone themselves.
        async Task Stream(string engine, string language, string label)
        {
            if (finishing) { End(null); return; }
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
                feed = doubaoAsr.AppendPcm;
            }
            else
            {
                var mars = engine == MarsVoice.Engine;
                var query = mars ? new Dictionary<string, string> { ["locale"] = language, ["phrases"] = string.Join(",", Hotwords(AppPrefs.Shared.Vocabulary)),
                    ["fallback"] = AppPrefs.Shared.VoiceFallback ? "auto" : "off",
                    ["prefer"] = AppPrefs.Shared.VoiceFallback && AppPrefs.Shared.VoiceLocalFirst ? "local" : "cloud" }
                    // A local model that takes a word list (Qwen3-ASR) hears the vocabulary too.
                    : new Dictionary<string, string> { ["phrases"] = string.Join(",", Hotwords(AppPrefs.Shared.Vocabulary)) };
                localAsr = new LocalAsr(serviceUrl, engine, Partial, Utterance, () => OnMain(() => End(null)),
                    err => OnMain(() => End(err)), query, mars ? Loc.T("Voice_MarsName") : null,
                    (model, reason) => OnMain(() => ActiveEngineLabel = Loc.Format(reason == "local-first" ? "Voice_ListeningLocal" : "Voice_ListeningFallback",
                        LocalVoiceModels.Shared.Model(model)?.DisplayName ?? model)));
                if (mars) localAsr.OnEndpoint = () => OnMain(joiner.Endpoint);
                feed = localAsr.AppendPcm;
            }
            // The microphone watchdog: armed now, so a capture that never delivers is caught too.
            var watched = string.IsNullOrEmpty(scripted);
            var inner = feed;
            VoiceTrace.Start(dispatcher);
            feed = pcm =>
            {
                if (take != Volatile.Read(ref generation)) return;
                if (watched) Interlocked.Exchange(ref lastPcm, DateTime.UtcNow.Ticks);
                chunkSeconds = pcm.Length / 32000.0;
                if (VoiceTrace.On) VoiceTrace.Write($"pcm captured {pcm.Length}");
                inner(pcm);
            };
            var micErr = await mic.StartAsync(feed, Level, scripted);
            if (take != generation || finishing) return;
            if (micErr is not null)
            {
                var micFail = mic.LastFailureTrouble == SpeechTrouble.None ? SpeechTrouble.NoMic : mic.LastFailureTrouble;
                Trouble = micFail;
                End(SpeechTroubles.Guide(micFail, "", micErr));
                return;
            }
            if (watched) Interlocked.Exchange(ref lastPcm, DateTime.UtcNow.Ticks);
            if (engine != "direct") StartSilenceTimer(); // a direct take is heard by the realtime run, never sent at a pause
        }

        // Every engine records the microphone. With microphone access off, Windows hands out silence without an error,
        // so a take would listen forever and hear nothing: say what to turn on instead.
        var micTrouble = string.IsNullOrEmpty(scripted) ? await Task.Run(SpeechTroubles.Microphone) : SpeechTrouble.None;
        if (take != generation) return;
        if (finishing) { End(null); return; }
        if (micTrouble != SpeechTrouble.None)
        {
            _ = Task.Run(() => CrashLog.Write($"voice: microphone unusable ({micTrouble}; {RequirementsChecker.DescribeMicrophoneState()})", null));
            Trouble = micTrouble;
            End(SpeechTroubles.Guide(micTrouble, "", null));
            return;
        }

        if (Direct) { await Stream("direct", "", Loc.T("Voice_Listening")); return; }
        if (kind == "local") { await Stream(arg, "", Loc.Format("Voice_ListeningLocal", LocalVoiceModels.Shared.Model(arg)?.DisplayName ?? arg)); return; }
        if (kind == MarsVoice.Engine) { await Stream(MarsVoice.Engine, arg, Loc.T("Voice_ListeningMars")); return; }
        if (kind == "doubao" && creds is not null) { await Stream("doubao", "", Loc.T("Voice_ListeningDoubao")); return; }

        // The menu still ticks the picked engine: say that this take falls back to Windows speech, and why.
        ActiveEngineLabel = Unready(AppPrefs.Shared) is { } picked
            ? Loc.Format("Voice_FallbackWindows", picked, SpeechLanguages.Name(arg))
            : Loc.Format("Voice_ListeningIn", SpeechLanguages.Name(arg));
        activeLang = arg;
        // Only open the waveform meter once Windows has accepted the take. An immediate
        // fallback to a streaming engine then opens the microphone just once.
        void WindowsReady()
        {
            _ = mic.StartAsync(_ => { }, Level, scripted);
            if (WatchesNoWords()) { silentWatch.Reset(enabled: true); onNoWords = HandleNoWords; }
            StartSilenceTimer();
        }
        void HandleNoWords(double elapsed)
        {
            silentWatch.Reset(enabled: false);
            onNoWords = null;
            if (InstalledModel() is null && !NoWordsHint.On)
            {
                // The hint switched off (NoWordsHint): this take keeps listening, as before issue #136.
                CrashLog.Write($"voice: Windows speech produced no words after {elapsed:0.0} s; no local model installed, hint off", null);
                return;
            }
            silenceTimer?.Stop(); silenceTimer = null;
            mic.Stop();
            ReleaseRecognizers();
            // Fall back only to an installed local model; never upload speech to the cloud or auto-download (issue #136).
            if (InstalledModel() is { } model)
            {
                CrashLog.Write($"voice: Windows speech produced no words after {elapsed:0.0} s; falling back to local:{model.Id}", null);
                _ = Stream(model.Id, "", Loc.Format("Voice_WindowsNoWordsFallbackLocal", model.ShortName));
                return;
            }
            CrashLog.Write($"voice: Windows speech produced no words after {elapsed:0.0} s; no local model installed", null);
            Trouble = SpeechTrouble.NoWords;
            End(SpeechTroubles.Guide(SpeechTrouble.NoWords, SpeechLanguages.Name(arg), null));
        }
        void Heard(string utt) => OnMain(() =>
        {
            if (via != "windows") return;
            if (utt.Length > 0) silentWatch.NoteWords();
            if (!string.IsNullOrEmpty(scripted)) CrashLog.Write($"voice: heard \"{utt}\" (windows{(sapiAsr is null ? "" : ":offline")} {arg})", null);
            lastActivity = DateTime.UtcNow;
            if (continuous) { latest = joiner.Commit(utt); lastChange = DateTime.UtcNow; onPartial(latest); }
            else { latest = utt; lastChange = DateTime.UtcNow; onPartial(utt); }
        });
        void NativePartial(string p) => OnMain(() => { if (via == "windows") ReportPartial(p); });
        void Finished() => OnMain(() => { if (via == "windows") End(null); });
        void Failed(string msg) => OnMain(() => { if (via == "windows") End(msg); });

        string? err = null;
        var trouble = SpeechTrouble.None;
        // Scripted test hook for simulating a started-but-silent WindowsSpeechAsr on machines without Online Speech enabled.
        if (!string.IsNullOrEmpty(scripted) && Environment.GetEnvironmentVariable("OPENSKYDIVE_TEST_SILENT_WIN_ASR") == "1")
        {
            CrashLog.Write("voice: injected silent WindowsSpeechAsr take (OPENSKYDIVE_TEST_SILENT_WIN_ASR=1)", null);
            WindowsReady();
            return;
        }
        bool Canceled() => take != Volatile.Read(ref generation) || Volatile.Read(ref finishing);
        var language = await Task.Run(() => WindowsSpeechAsr.Match(arg));
        if (take != generation) return;
        if (finishing) { End(null); return; }
        if (language is not null)
        {
            var asr = new WindowsSpeechAsr();
            err = await Task.Run(() => asr.StartAsync(language, NativePartial, Heard, Finished, Failed, Canceled));
            if (take != generation) { _ = Task.Run(asr.Dispose); return; }
            if (err is null)
            {
                winAsr = asr;
                if (finishing) _ = asr.FinishAsync();
                else WindowsReady();
                return;
            }
            trouble = asr.Trouble;
            await Task.Run(asr.Dispose);
            if (take != generation) return;
            if (finishing) { End(null); return; }
        }
        // Online speech recognition is off, no dictation pack serves the language or the recognizer refused to start.
        // A local model the user installed, or Mars Voice on the account, hears far better than the offline desktop
        // recognizer (SAPI), and needs nothing from Windows speech.
        if (trouble != SpeechTrouble.None && Fallback()) return;
        var sapi = new SapiSpeechAsr();
        var sapiErr = await Task.Run(() => sapi.Start(arg, scripted, NativePartial, Heard, Finished, Failed, Canceled));
        if (take != generation) { _ = Task.Run(sapi.Dispose); return; }
        if (sapiErr is null)
        {
            sapiAsr = sapi;
            ActiveEngineLabel = Loc.Format("Voice_ListeningOffline", SpeechLanguages.Name(arg));
            if (finishing) sapi.Finish();
            else WindowsReady();
            return;
        }
        if (finishing) { End(null); return; }
        trouble = SpeechTroubles.Worst(trouble, sapi.Trouble);
        err ??= sapiErr;
        if (Fallback()) return;
        var guide = SpeechTroubles.Guide(trouble, SpeechLanguages.Name(arg), err);
        CrashLog.Write($"voice: no recognizer started ({trouble}): {err}", null);
        Trouble = trouble;
        End(guide);

        bool Fallback()
        {
            // A local model or Mars Voice cannot hear either when the microphone itself is the problem.
            if (trouble is SpeechTrouble.MicDenied or SpeechTrouble.NoMic) return false;
            if (InstalledModel() is { } model) { _ = Stream(model.Id, "", Loc.Format("Voice_WindowsFallbackLocal", model.DisplayName)); return true; }
            if (MarsVoice.Available) { _ = Stream(MarsVoice.Engine, arg, Loc.T("Voice_WindowsFallbackMars")); return true; }
            return false;
        }
    }

}
