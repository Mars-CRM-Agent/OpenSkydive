using System.Text.Json;
using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>
/// Tasks the service runs beside the bar's own (src/agent/sched.js, config agent.concurrent): their steps carry an
/// agent id ending in "@&lt;n&gt;" (planner:&lt;model&gt;@2), so they keep a row of their own in the task list while the bar
/// runs, and their end shows in that row with its result instead of finishing the bar's task.
/// </summary>
public sealed class SideTasks
{
    readonly Dictionary<string, string> agentOf = []; // run id -> agent id

    public static bool IsSide(string agentId) => agentId.StartsWith("planner:", StringComparison.Ordinal) && agentId.Contains('@');

    /// <summary>A task event (beside another task): its row before its first step, as a step with no point.</summary>
    public static AgentEvent? Decode(JsonElement o, string? run)
    {
        static string? Str(JsonElement e, string k) => e.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        if (Str(o, "beside") is null || Str(o, "agent_id") is not { } id) return null;
        return new AgentEvent.Step(run, id, Str(o, "agent"), null, "starting", Str(o, "instruction"), null);
    }

    public void Step(string? run, string agentId)
    {
        if (run is null || !IsSide(agentId)) return;
        if (agentOf.Count > 50) agentOf.Clear();
        agentOf[run] = agentId;
    }

    /// <summary>The agent id of a side task's run that just ended (once), or null for any other run.</summary>
    public string? Ended(string? run) => run is not null && agentOf.Remove(run, out var id) ? id : null;
}

public sealed partial class HudModel
{
    readonly SideTasks sideTasks = new();
    /// <summary>A task beside the bar's own ended: its agent id, whether it is done, and its result.</summary>
    public event Action<string, bool, string>? SideEnded;

    bool SideEnd(AgentEvent ev)
    {
        if (ev is not AgentEvent.Final f || sideTasks.Ended(f.RunId) is not { } id) return false;
        SideEnded?.Invoke(id, f.Ok, f.Result);
        return true;
    }

    /// <summary>Steers the run; when the scheduler (agent.concurrent) starts the words as a task of their own, the bar
    /// says "New task", not "Steering", even when the running task's status already replaced the line (the same as macOS HUDModel.submit).</summary>
    async Task SteerOrSplitAsync(string run, string instruction, Dictionary<string, object?>? context)
    {
        var id = await client.SteerAsync(run, instruction, context);
        if (id is null || id == run) return;
        dispatcher.TryEnqueue(() =>
        {
            if (runId != run || Phase != HudPhase.Running) return; // that task has ended: nothing to relabel
            Activity = Loc.Format("Bar_NewTask", instruction);
            Note(Activity);
            Notify();
        });
    }
}

/// <summary>The failed row's mark: a circle with a cross, drawn like the done row's circle with a check
/// (OutputCard.CreateCheckCircleGlyph), the same mark macOS shows (SF Symbol xmark.circle).</summary>
static class FailedGlyph
{
    public static Microsoft.UI.Xaml.FrameworkElement Create(Windows.UI.Color ink)
    {
        var canvas = new Microsoft.UI.Xaml.Controls.Canvas { Width = 16, Height = 16, VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment.Center };
        var brush = new Microsoft.UI.Xaml.Media.SolidColorBrush(ink);
        canvas.Children.Add(new Microsoft.UI.Xaml.Shapes.Ellipse { Width = 15, Height = 15, Stroke = brush, StrokeThickness = 1.4 });
        Microsoft.UI.Xaml.Shapes.Line Stroke(double x1, double y1, double x2, double y2) => new()
        {
            X1 = x1, Y1 = y1, X2 = x2, Y2 = y2, Stroke = brush, StrokeThickness = 1.5,
            StrokeStartLineCap = Microsoft.UI.Xaml.Media.PenLineCap.Round, StrokeEndLineCap = Microsoft.UI.Xaml.Media.PenLineCap.Round,
        };
        canvas.Children.Add(Stroke(5.2, 5.2, 9.8, 9.8));
        canvas.Children.Add(Stroke(9.8, 5.2, 5.2, 9.8));
        return canvas;
    }
}
