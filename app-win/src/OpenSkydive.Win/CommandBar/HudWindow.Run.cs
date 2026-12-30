namespace OpenSkydive.CommandBar;

public sealed partial class HudWindow
{
    void WatchRun()
    {
        runBadge.Hidden += companion.CancelLaunch;
        runBadge.Shown += () => companion.Launch(runBadge.Departure);
        Model.StepReceived += (id, agent, pt, line, ownStep) =>
        {
            var fromBar = ownStep && !id.StartsWith("mcp:", StringComparison.Ordinal) && !SideTasks.IsSide(id);
            companion.Follow(id, agent, pt, fromBar);
            // Any agent's step, the bar's own or another client's: the result card must not cover where it acts.
            if (pt is { } at) { outputFloat.Dodge(at); runBadge.Dodge(at); }
            if (fromBar)
            {
                board.Remove(id);
                if (pt is { } p) { runBadge.Pulse(p); outputFloat.Follow(p); }
            }
            else board.Step(id, agent, line);
        };
        Model.RunStarted += StartRun;
        Model.SideEnded += (id, ok, text) =>
        {
            companion.EndSide(id, ok);
            board.End(id, ok, text);
        };
        Model.RunEnded += _ => companion.EndRun(stopped: Model.Phase != HudPhase.Finished);
    }

    void StartRun()
    {
        companion.ClearRun();
        if (Model.IsListening || Model.Consent is not null) return;
        HideForRun();
    }
}
