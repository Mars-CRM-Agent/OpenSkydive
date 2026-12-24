namespace OpenSkydive.CommandBar;

/// <summary>The onboarding first-task step of the usage log (docs/usage-log.md): the service keeps these events
/// only while the usage log is on, and never the task's words.</summary>
public sealed partial class AgentClient
{
    /// <summary>Tells the service the onboarding first-task page was shown (POST /agent/onboarding).</summary>
    public async Task OnboardingSeenAsync()
    {
        try { using var _ = (await PostAsync("agent/onboarding", new() { ["event"] = "seen" }, TimeSpan.FromSeconds(5))).Doc; }
        catch { /* the page never waits on the log */ }
    }
}
