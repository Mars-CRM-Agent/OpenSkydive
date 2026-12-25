using System.Text.Json;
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
}
