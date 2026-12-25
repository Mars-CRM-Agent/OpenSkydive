using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>
/// Scripted preview states for parity capture (<c>--show hud|typing|listening|running|steer|stopped|finished|output|failed|consent|tasks</c>),
/// matching the macOS app's <c>HUDModel+Preview.swift</c> copy word for word.
/// </summary>
public sealed partial class HudModel
{
    static string? PreviewResult()
    {
        var args = Environment.GetCommandLineArgs();
        var i = Array.FindIndex(args, a => string.Equals(a, "--preview-result", StringComparison.OrdinalIgnoreCase));
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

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
                Text = task;
                ListeningStatus = Loc.Format("Voice_ListeningIn", "English (United States)");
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
