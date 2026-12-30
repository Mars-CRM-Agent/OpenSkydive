using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>SSE event handling and display-label formatting for <see cref="HudModel"/>.</summary>
public sealed partial class HudModel
{
    async Task FollowEventsAsync(CancellationToken ct)
    {
        await foreach (var ev in client.EventsAsync(ct))
            dispatcher.TryEnqueue(() => HandleEvent(ev));
    }

    void HandleEvent(AgentEvent ev)
    {
        // A ring the planner drew (mark_screen) shows whoever's run it is: this bar's, a decider's or an MCP agent's.
        if (pointMarks.Take(ev)) return; // a ring or pen strokes (mark_screen), or the screen board (BoardOverlay)
        if (ev is AgentEvent.Step step)
        {
            if (step.RunId is { } ended && endedRuns.Contains(ended)) return;
            var line = DescribeStep(step.Action, step.App, step.Label);
            var name = DisplayAgent(step.Agent);
            var key = step.AgentId ?? name;
            var ownStep = step.RunId is not null && Phase == HudPhase.Running && IsMine(step.RunId);
            sideTasks.Step(step.RunId, key);
            if (step.RunId is not null && Phase != HudPhase.Running && step.RunId != runId && step.RunId != LastRunId && !endedRuns.Contains(step.RunId))
            {
                foreignRuns.Add(step.RunId);
                if (foreignRuns.Count > 200) foreignRuns.Clear();
            }
            else if (ownStep)
            {
                activeAgentId = key;
                Activity = line;
                Note(line);
                Notify();
            }
            StepReceived?.Invoke(key, name, step.Point, line, ownStep);
            return;
        }

        if (SideEnd(ev)) return;
        if (Phase != HudPhase.Running && ev.RunId is not null && ev.RunId != runId && ev.RunId != LastRunId && !endedRuns.Contains(ev.RunId))
        {
            foreignRuns.Add(ev.RunId);
            return;
        }

        switch (ev)
        {
            case AgentEvent.Status st when IsMine(st.RunId) && Phase == HudPhase.Running:
                if (st.State is "stopped" or "error" or "done") { Finish(st.RunId, st.State == "done", st.Message ?? st.State); return; }
                var state = Loc.Word(st.State.Length == 0 ? st.State : char.ToUpperInvariant(st.State[0]) + st.State[1..]);
                Activity = string.IsNullOrEmpty(st.Message) ? state : $"{state} · {st.Message}";
                Note(Activity);
                Notify();
                break;
            case AgentEvent.Text tx when IsMine(tx.RunId) && Phase == HudPhase.Running:
                var combined = Activity + tx.Delta;
                Activity = combined.Length > 120 ? combined[^120..] : combined;
                if (streaming && transcript.Count > 0) transcript[^1] += tx.Delta;
                else { transcript.Add(tx.Delta); streaming = true; }
                Notify();
                break;
            case AgentEvent.Final fin when IsMine(fin.RunId):
                OffersSignIn = fin.OfferSignIn || fin.Code is "no_model" or "no_plan" or "free_used"; // all fixed under Settings > Account
                OffersSetup = fin.Code is "not_ready" or "permission"; // fixed in Onboarding Setup
                OffersBrowser = fin.Code is { } c && c.StartsWith("browser_off:", StringComparison.Ordinal) ? c["browser_off:".Length..] : null;
                Finish(fin.RunId, fin.Ok, fin.Result);
                break;
            case AgentEvent.Voice v:
                OnVoice(v);
                break;
        }
    }

    /// <summary>A voice event of this bar's run, also once it ended: the spoken answer arrives after the final event, so
    /// an ended run of ours still speaks; another client's run never does (HUDModel.ownsVoice on macOS).</summary>
    bool OwnsVoice(string? run) => run is null || run == runId || (!foreignRuns.Contains(run) && (endedRuns.Contains(run) || run == LastRunId));

    bool IsMine(string? run) => run is null || (runId is not null ? run == runId : !endedRuns.Contains(run) && !foreignRuns.Contains(run) && run != LastRunId);

    void Finish(string? run, bool ok, string result)
    {
        if (Phase != HudPhase.Running) return;
        MarkEnded(runId ?? run);
        Phase = ok ? HudPhase.Finished : HudPhase.Failed;
        Activity = string.IsNullOrEmpty(result) ? (ok ? Loc.T("Bar_Done") : Loc.T("Bar_Failed")) : result;
        Note(Activity);
        Recall.Record(Activity, ok);
        RunEnded?.Invoke(activeAgentId);
        activeAgentId = null;
        Notify();
        if (pendingSteers.Count > 0)
        {
            var rest = string.Join("\n", pendingSteers.Select(p => p.Text));
            var heard = pendingSteers.Any(p => Heard(p.Context));
            pendingSteers.Clear();
            Submit(rest, heard: heard);
        }
    }

    public static string DisplayAgent(string? raw)
    {
        var s = (raw ?? "").Trim();
        if (s.Length == 0 || s == "unknown") return "MCP Agent";
        var baseName = s.Split('/')[0].ToLowerInvariant();
        return baseName switch
        {
            "claude-code" or "claude" => "Claude Code",
            "codex" or "codex-cli" => "Codex",
            "grok" or "grok-cli" => "Grok",
            "antigravity" or "agy" => "Antigravity",
            "opencode" => "OpenCode",
            _ => s,
        };
    }

    public static string DescribeStep(string? action, string? app, string? label)
    {
        var verb = Loc.Word(string.IsNullOrWhiteSpace(action) ? "Step" : TitleCase(action.Replace('_', ' ')));
        var shown = string.IsNullOrWhiteSpace(label) || label.StartsWith("element ", StringComparison.Ordinal) ? null : label;
        return (shown, app) switch
        {
            (null, null) => verb,
            (null, not null) => Tight(Loc.Format("Step_VerbInApp", verb, Mark), app),
            (not null, null) when action == "type" => Loc.Format("Step_Typing", shown),
            (not null, not null) when action == "type" => Tight(Loc.Format("Step_TypingInApp", shown, Mark), app),
            (not null, null) => Loc.Format("Step_VerbLabel", verb, shown),
            (not null, not null) => Tight(Loc.Format("Step_VerbLabelInApp", verb, shown, Mark), app),
        };
    }

    const string Mark = "\u0001";
    /// <summary>The Chinese step strings put a space on each side of the app name, which suits "在 Word 中" but not
    /// "在 记事本 中": a space beside the name goes when the name and the character beyond it are both Chinese (or Japanese).
    /// The quoted text the user typed is never touched (as on macOS, HUDLabels.tight).</summary>
    public static string Tight(string marked, string app)
    {
        static bool Wide(char c) => c is >= '\u2E80' and <= '\u9FFF' or >= '\uF900' and <= '\uFAFF';
        var i = marked.IndexOf(Mark, StringComparison.Ordinal);
        if (i < 0) return marked;
        var s = marked.Remove(i, 1).Insert(i, app);
        if (app.Length == 0) return s;
        var end = i + app.Length;
        if (end + 1 < s.Length && s[end] == ' ' && Wide(app[^1]) && Wide(s[end + 1])) s = s.Remove(end, 1);
        if (i >= 2 && s[i - 1] == ' ' && Wide(app[0]) && Wide(s[i - 2])) s = s.Remove(i - 1, 1);
        return s;
    }

    /// <summary>"double_click" -> "Double Click", the form the runtime word table is keyed by (as on macOS).</summary>
    static string TitleCase(string s) =>
        string.Join(' ', s.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(w => char.ToUpperInvariant(w[0]) + w[1..].ToLowerInvariant()));
}
