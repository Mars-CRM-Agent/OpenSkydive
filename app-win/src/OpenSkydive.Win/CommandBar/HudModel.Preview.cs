using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>
/// Scripted preview states for parity capture (<c>--show hud|typing|listening|listening-flow|running|steer|stopped|finished|output|failed|consent|consent-step|tasks</c>),
/// matching the macOS app's <c>HUDModel+Preview.swift</c> copy word for word.
/// </summary>
public sealed partial class HudModel
{
    static string? PreviewResult() => PreviewArg("--preview-result");

    static string? PreviewArg(string name)
    {
        var args = Environment.GetCommandLineArgs();
        var i = Array.FindIndex(args, a => string.Equals(a, name, StringComparison.OrdinalIgnoreCase));
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

    /// <summary><c>--preview-level 0-1</c>: the listening preview's loudness (its glow), 0.45 by default.</summary>
    static double PreviewLevel() =>
        double.TryParse(PreviewArg("--preview-level"), System.Globalization.NumberStyles.Float,
            System.Globalization.CultureInfo.InvariantCulture, out var v) ? Math.Clamp(v, 0, 1) : 0.45;

    public void ApplyPreview(string state, TaskBoard board)
    {
        IsListening = false;
        Consent = null;
        StartFresh = false;
        CloseMenus();
        OutputOpen = false;
        LastRunId = null;
        Text = "";
        Activity = "";
        transcript.Clear();
        board.Clear();

        var task = Loc.T("Preview_Task");
        switch (state.Trim().ToLowerInvariant())
        {
            case "typing":
                Phase = HudPhase.Idle;
                Text = task;
                break;
            case "listening":
                Phase = HudPhase.Idle;
                IsListening = true;
                // `--preview-result ""` previews listening before any words arrive (the status line instead of a take).
                Text = PreviewResult() ?? task;
                ListeningStatus = Loc.Format("Voice_ListeningIn", "English (United States)");
                levels[0] = 0.35; levels[1] = 0.80; levels[2] = 0.55; levels[3] = 0.95; levels[4] = PreviewLevel();
                break;
            case "listening-flow":
                Phase = HudPhase.Idle;
                ListeningStatus = Loc.Format("Voice_ListeningIn", "English (United States)");
                levels[0] = 0.35; levels[1] = 0.80; levels[2] = 0.55; levels[3] = 0.95; levels[4] = PreviewLevel();
                StartListeningFlow();
                break;
            case "fallback":
                // The line after Windows speech heard no words and a local model took over; `--preview-result <model name>`
                // checks that the widest name still fits (default Qwen3-ASR, the widest built-in first word).
                Phase = HudPhase.Idle;
                IsListening = true;
                ListeningStatus = Loc.Format("Voice_WindowsNoWordsFallbackLocal", (PreviewResult() ?? "Qwen3-ASR").Split(' ', 2)[0]);
                levels[0] = 0.35; levels[1] = 0.80; levels[2] = 0.55; levels[3] = 0.95; levels[4] = 0.45;
                break;
            case "running":
                Phase = HudPhase.Running;
                Activity = Loc.T("Preview_Clicking");
                transcript.Add(Loc.T("Bar_Planning"));
                transcript.Add(Activity);
                break;
            case "steer":
                Phase = HudPhase.Running;
                Text = Loc.T("Preview_Steer");
                Activity = Loc.T("Preview_Clicking");
                transcript.Add(Loc.T("Bar_Planning"));
                transcript.Add(Activity);
                break;
            case "stopped":
                Phase = HudPhase.Idle;
                LastRunId = "preview-run";
                transcript.Add(Loc.T("Bar_Planning"));
                transcript.Add(Loc.T("Bar_Stopped"));
                break;
            case "finished":
            case "output":
                Phase = HudPhase.Finished;
                LastRunId = "preview-run";
                OutputOpen = state.Equals("output", StringComparison.OrdinalIgnoreCase);
                // `--preview-result <text>`: a long or CJK result, to check that the collapsed card wraps inside its glass.
                Activity = PreviewResult() ?? "12 + 44 = 56";
                Recall.Record(Activity, ok: true); // `--then` checks of "say that again" find it
                transcript.Add(Loc.T("Bar_Planning"));
                transcript.Add(Loc.T("Preview_Clicking"));
                transcript.Add("12 + 44 = 56");
                break;
            case "failed":
                Phase = HudPhase.Failed;
                // `--preview-result <text>`: a task that could not finish (its credits line and details), to check the card's spacing.
                Activity = PreviewResult() ?? Loc.T("Voice_DoubaoNeedsKeys");
                transcript.Add(Activity);
                break;
            case "consent":
                // A payment held for the user's answer (HudView.Consent); `--preview-result <text>` sets the question.
                Phase = HudPhase.Running;
                Consent = new PaymentConsent("preview", null, PreviewResult() ?? Loc.T("Preview_Consent"));
                break;
            case "consent-buttons":
                // The same question once spoken answers are off for it (the service could not judge other words).
                Phase = HudPhase.Running;
                Consent = new PaymentConsent("preview", null, PreviewResult() ?? Loc.T("Preview_Consent"), ButtonsOnly: true);
                break;
            case "consent-step":
                // The amount step after a spoken yes (HudView.ConsentStep); `--preview-result <retry>` shows its hint.
                Phase = HudPhase.Running;
                Consent = new PaymentConsent("preview", null, Loc.T("Preview_Consent"), Step: new AmountStep("¥99", true, DateTime.UtcNow.AddSeconds(8), PreviewResult()));
                break;
            case "side-tasks": // the bar's own run with two tasks beside it: one acting, one that could not finish
                Phase = HudPhase.Running;
                Activity = Loc.T("Preview_Clicking");
                transcript.Add(Activity);
                board.Step("planner:p@2", "Mars-2.0 Flare 2", DescribeStep("type", "Excel", Loc.T("Preview_SideTyping")));
                board.Step("planner:p@3", "Mars-2.0 Flare 3", DescribeStep("click", "Word", Loc.T("Preview_SideSave")));
                board.End("planner:p@3", false, Loc.T("Preview_SideFailed"));
                break;
            case "tasks":
                Phase = HudPhase.Idle;
                board.Step("mcp:claude-code", "Claude Code", "Typing \u201CMilk, eggs, oats\u201D in Notes");
                board.Step("mcp:codex", "Codex", "Click \u201C+\u201D in Calculator");
                break;
            default:
                Phase = HudPhase.Idle;
                break;
        }
        Notify();
        LevelsChanged?.Invoke();
    }
}
