namespace OpenSkydive.CommandBar;

/// <summary>The onboarding first-task step of the usage log (docs/usage-log.md): the service keeps these events
/// only while the usage log is on, and never the task's words.</summary>
public sealed partial class AgentClient
{
    /// <summary>Tells the service the onboarding first-task page was shown (POST /agent/onboarding). The app may have
    /// just started its service (opened straight on this page), so it tries for about 30 s until the service answers.</summary>
    public async Task OnboardingSeenAsync()
    {
        for (var i = 0; i < 15; i++)
        {
            try
            {
                var (status, doc) = await PostAsync("agent/onboarding", new() { ["event"] = "seen" }, TimeSpan.FromSeconds(3));
                doc.Dispose();
                if (status is >= 200 and < 500) return; // kept, or refused for good: either way not worth repeating
            }
            catch { /* not up yet; the page never waits on the log */ }
            await Task.Delay(TimeSpan.FromSeconds(2));
        }
    }
}
