using OpenSkydive.Win.Shell;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

public enum HudPhase { Idle, Running, Queued, Finished, Failed }
public enum HudMode { Fresh, Steer, ContinueLast }

/// <summary>
/// State machine for the command bar: run phase, steering, continuation, queueing while the
/// service is unavailable, health polling, and SSE event tracking.
/// </summary>
public sealed partial class HudModel : IDisposable
{
    readonly DispatcherQueue dispatcher;
    readonly AgentClient client;
    readonly string serviceUrl;
    readonly VoiceInput voice;
    readonly PointMarks pointMarks;
    /// <summary>The screen board as the result card avoids it (BoardKeepOut.cs).</summary>
    internal BoardKeepOut? BoardKeepOut => pointMarks.BoardKeepOut;
    /// <summary>What was under the pointer when the user started speaking (PointerContext), sent as the request context.</summary>
    PointerContext? pointer;
    readonly CancellationTokenSource cts = new();
    readonly List<string> transcript = [];
    readonly List<(string Text, bool Heard)> queued = []; // Heard: the words came by voice
    readonly List<(string Text, Dictionary<string, object?>? Context)> pendingSteers = [];
    readonly HashSet<string> endedRuns = new(StringComparer.Ordinal);
    readonly HashSet<string> foreignRuns = new(StringComparer.Ordinal);
    readonly double[] levels = [0.12, 0.12, 0.12, 0.12, 0.12];
    DispatcherQueueTimer? pollTimer;
    string? runId, activeAgentId;
    bool streaming;

    public HudPhase Phase { get; private set; } = HudPhase.Idle;
    /// <summary>The run ended because nothing can decide (signed out, no model): the output card offers Sign in.</summary>
    public bool OffersSignIn { get; private set; }
    /// <summary>The run ended before turn 1 because the helper or permissions are not ready: the output card offers Check setup.</summary>
    public bool OffersSetup { get; private set; }
    /// <summary>The run was refused in a browser that is off (issue #65): the output card offers to turn it on, after a confirmation.</summary>
    public string? OffersBrowser { get; set; }
    /// <summary>Asks to turn the offered browser on: Settings › Browsers opens with its confirmation (HudWindow).</summary>
    public Action<string>? TurnOnBrowser { get; set; }
    /// <summary>Opens Settings &gt; Account (HudWindow).</summary>
    public Action? OpenAccount { get; set; }
    /// <summary>Opens Onboarding Setup &amp; Permissions page (HudWindow).</summary>
    public Action? OpenSetup { get; set; }
    public bool IsListening { get; private set; }
    string text = "";
    public string Text { get => text; set { text = value; if (value.Length == 0) FieldHeard = false; } }
    /// <summary>The field holds words a voice take put there, maybe edited since; emptying the field clears it.</summary>
    internal bool FieldHeard { get; set; }
    public string Activity { get; private set; } = "";
    public string ListeningStatus { get; private set; } = "";
    /// <summary>The panel has room under the status row for an open menu (Voice or Agent), as the macOS HUDModel.menu(_:needsRoom:).</summary>
    public bool Expanded => menusNeedingRoom.Count > 0;
    readonly HashSet<string> menusNeedingRoom = new(StringComparer.Ordinal);
    public void Menu(string name, bool needsRoom) { if (needsRoom) menusNeedingRoom.Add(name); else menusNeedingRoom.Remove(name); }
    /// <summary>Closes every menu (a run starts, the bar is reset).</summary>
    public event Action? MenusClosed;
    void CloseMenus() { if (menusNeedingRoom.Count == 0) return; menusNeedingRoom.Clear(); MenusClosed?.Invoke(); }
    public bool OutputOpen { get; private set; }
    public bool StartFresh { get; private set; }
    public string? LastRunId { get; private set; }
    public HealthStatus? Health { get; private set; }
    public IReadOnlyList<string> Transcript => transcript;
    public IReadOnlyList<double> Levels => levels;
    public bool IsBusy => Phase == HudPhase.Running || IsListening;

    public HudMode Mode => StartFresh ? HudMode.Fresh : Phase == HudPhase.Running ? HudMode.Steer : LastRunId is not null ? HudMode.ContinueLast : HudMode.Fresh;

    public event Action? StateChanged;
    public event Action? LevelsChanged;
    public event Action<string, string, ScreenPoint?, string>? StepReceived;
    public event Action<string?>? RunEnded;
    public event Action? RunStarted;

    public HudModel(DispatcherQueue dispatcher, string serviceUrl = "http://127.0.0.1:18790")
    {
        this.dispatcher = dispatcher;
        this.serviceUrl = serviceUrl;
        client = new AgentClient(serviceUrl);
        voice = new VoiceInput(dispatcher);
        pointMarks = new PointMarks(client, dispatcher, () => Text, PointShot) { BoardCleared = BoardCleared };
        BrowserControl.Changed += OnBrowserChanged;
        // Windows speech may fall back to another engine after Start returned: show what this take really uses.
        voice.EngineLabelChanged += () =>
        {
            if (!IsListening || voice.ActiveEngineLabel.Length == 0) return;
            ListeningStatus = voice.ActiveEngineLabel;
            Notify();
        };

        pollTimer = dispatcher.CreateTimer();
        pollTimer.Interval = TimeSpan.FromSeconds(4);
        pollTimer.Tick += async (_, _) => await PollHealthAndFlushAsync();
        pollTimer.Start();

        _ = PollHealthAndFlushAsync();
        _ = FollowEventsAsync(cts.Token);
        _ = FollowConsentsAsync(cts.Token);
    }

    /// <summary><paramref name="voice"/>: the words came by voice (voice mode or push-to-talk); the service then shows the task's steps in front (src/agent/stage.js) and may take one picture of the main screen for it (docs/screen-context.md). Typed text says "typed", and a take sent another way (from the field while it listens, or kept for later: <paramref name="heard"/>) "dictated": only typed words may open a terminal or a password manager (src/agent/kept-apps.js).</summary>
    public void Submit(string? said = null, Dictionary<string, object?>? point = null, bool voice = false, bool heard = false)
    {
        var instruction = (said ?? Text).Trim();
        if (instruction.Length == 0) return;
        heard |= said is null && FieldHeard;
        if (said is null) Text = "";
        if (RecallReply(instruction)) { pointer = null; return; }
        var context = (pointer ?? PointerContext.Capture())?.Json();
        if (point is not null) (context ??= [])["point"] = point;
        // Point shots off: the service takes no shot of its own for "this" (src/point/context.js); the pointer still goes.
        else if (!AppPrefs.Shared.PointShots && context is not null) context["point"] = new Dictionary<string, object?> { ["shots"] = false };
        (context ??= [])["input"] = voice ? "voice" : heard ? "dictated" : "typed";
        pointer = null;
        switch (Mode)
        {
            case HudMode.Steer:
                Activity = Loc.Format("Bar_Steering", instruction);
                Note(Activity);
                Notify();
                if (runId is not null) _ = SteerOrSplitAsync(runId, instruction, context);
                else pendingSteers.Add((instruction, context));
                break;
            case HudMode.ContinueLast:
                Begin(Loc.Format("Bar_Continuing", instruction));
                var last = LastRunId;
                _ = Task.Run(async () =>
                {
                    var id = await client.SteerAsync(last, instruction, context);
                    dispatcher.TryEnqueue(() =>
                    {
                        if (id is not null) Started(id);
                        else _ = RequestAsync(instruction, null, context);
                    });
                });
                break;
            default:
                var thread = StartFresh ? "new" : null;
                StartFresh = false;
                Begin(Loc.T("Bar_Planning"));
                _ = RequestAsync(instruction, thread, context);
                break;
        }
    }

    public void NewTask()
    {
        SpeechOutput.Shared.Stop();
        StartFresh = true;
        LastRunId = null;
        Text = "";
        if (Phase is not (HudPhase.Running or HudPhase.Queued)) { Phase = HudPhase.Idle; Activity = ""; CloseMenus(); OutputOpen = false; }
        Notify();
    }

    public void SetOutputOpen(bool open)
    {
        if (OutputOpen == open) return;
        OutputOpen = open;
        Notify();
    }

    /// <param name="expired">The card timed out (OutputExpiry): a reply still being spoken carries on.</param>
    public void DismissOutput(bool expired = false)
    {
        if (Phase is HudPhase.Running or HudPhase.Idle) return;
        if (!expired) SpeechOutput.Shared.Stop();
        Recall.Release();
        queued.Clear();
        OffersSignIn = false; VoiceNote = null;
        OffersSetup = false;
        OffersBrowser = null;
        VoiceFix = SpeechTrouble.None;
        Phase = HudPhase.Idle;
        Activity = "";
        CloseMenus();
        OutputOpen = false;
        Notify();
    }

    /// <summary>The Stop button, Esc and the voice key during a run: one press ends voice mode (the microphone) and the
    /// task (its live video) together; stopping only the microphone left the run and its screen capture going.</summary>
    public void Stop()
    {
        SpeechOutput.Shared.Stop();
        // An open payment question: not paid, and the service ends the task and says so.
        var refused = RefuseConsent("stopped");
        if (IsListening) EndVoice(send: false);
        if (!refused) StopRun();
    }

    /// <summary>Ends the bar's run; voice mode, if on, is left as it is.</summary>
    void StopRun()
    {
        SpeechOutput.Shared.Stop();
        if (Phase != HudPhase.Running) return;
        var id = runId;
        ConfirmStop(id, Activity, activeAgentId); // HudModel.StopConfirm: sent again until the service confirms
        MarkEnded(id);
        pendingSteers.Clear();
        Phase = HudPhase.Idle;
        Activity = Loc.T("Bar_Stopped");
        Note(Activity);
        CloseMenus();
        OutputOpen = false;
        RunEnded?.Invoke(activeAgentId);
        activeAgentId = null;
        Notify();
    }

    public async Task SetDeciderAsync(Dictionary<string, object?> body)
    {
        await client.SetDeciderAsync(body);
        await PollHealthAndFlushAsync();
    }

    void Begin(string line)
    {
        SpeechOutput.Shared.Stop();
        Recall.Release();
        if (runId is not null) endedRuns.Add(runId);
        pendingSteers.Clear();
        OffersSignIn = false; VoiceNote = null;
        OffersSetup = false;
        OffersBrowser = null;
        VoiceFix = SpeechTrouble.None;
        Phase = HudPhase.Running;
        runId = null;
        Activity = line;
        transcript.Clear();
        transcript.Add(line);
        streaming = false;
        CloseMenus();
        OutputOpen = false;
        Notify();
        RunStarted?.Invoke();
    }

    async Task RequestAsync(string instruction, string? thread, Dictionary<string, object?>? context = null)
    {
        var result = await client.RunAsync(instruction, context, thread);
        dispatcher.TryEnqueue(() =>
        {
            if (result.Started) { Started(result.Value); return; }
            if (Phase != HudPhase.Running || runId is not null) return;
            queued.Add((instruction, Heard(context)));
            pendingSteers.Clear();
            Phase = HudPhase.Queued;
            Activity = Loc.Format("Bar_Queued", instruction, result.Value);
            RunEnded?.Invoke(activeAgentId);
            activeAgentId = null;
            Notify();
        });
    }

    void Started(string id)
    {
        if (Phase != HudPhase.Running || runId is not null)
        {
            if (Phase != HudPhase.Running) LastRunId = StartFresh ? null : id;
            return;
        }
        endedRuns.Remove(id);
        runId = id;
        var toSend = pendingSteers.ToArray();
        pendingSteers.Clear();
        foreach (var s in toSend) _ = SteerOrSplitAsync(id, s.Text, s.Context);
    }

    async Task PollHealthAndFlushAsync()
    {
        var h = await client.HealthAsync(cts.Token);
        dispatcher.TryEnqueue(() =>
        {
            var changed = !Equals(Health, h);
            Health = h;
            WatchRun(h);
            if (Phase == HudPhase.Queued && queued.Count > 0 && Health is { Ok: true })
            {
                var next = queued[0];
                queued.RemoveAt(0);
                Phase = HudPhase.Idle;
                Submit(next.Text, heard: next.Heard);
                return;
            }
            if (changed) Notify();
        });
    }

    void MarkEnded(string? id) { if (id is null) return; endedRuns.Add(id); if (!StartFresh) LastRunId = id; runId = null; }
    void Note(string line) { streaming = false; if (transcript.Count == 0 || transcript[^1] != line) { transcript.Add(line); if (transcript.Count > 80) transcript.RemoveAt(0); } }
    void Notify() => StateChanged?.Invoke();
    static bool Heard(Dictionary<string, object?>? context) => context?.GetValueOrDefault("input") as string != "typed";

    public void Dispose()
    {
        SpeechOutput.Shared.Stop();
        cts.Cancel();
        pollTimer?.Stop();
        BrowserControl.Changed -= OnBrowserChanged;
        voice.Dispose();
        cts.Dispose();
    }
}
