using OpenSkydive.Win.Shell;
using Microsoft.UI.Dispatching;
namespace OpenSkydive.CommandBar;

public sealed partial class HudModel
{
    DispatcherQueueTimer? flowTimer;

    /// <summary>
    /// <c>--show listening-flow</c>: a scripted take for recordings of the listening glow and the band behind its words.
    /// The bar opens idle, starts listening at 1.5 s (the status line), the words arrive in four partials from 3.5 s,
    /// clear at 8 s while it keeps listening, and listening ends at 10 s.
    /// </summary>
    void StartListeningFlow()
    {
        var task = Loc.T("Preview_Task");
        var steps = new (double At, bool Listening, string Text)[]
        {
            (1.5, true, ""),
            (3.5, true, task[..Math.Min(2, task.Length)]),
            (4.0, true, task[..(task.Length * 2 / 5)]),
            (4.5, true, task[..(task.Length * 3 / 4)]),
            (5.0, true, task),
            (8.0, true, ""),
            (10.0, false, ""),
        };
        var started = DateTime.UtcNow;
        int next = 0;
        flowTimer?.Stop();
        flowTimer = DispatcherQueue.GetForCurrentThread().CreateTimer();
        flowTimer.Interval = TimeSpan.FromMilliseconds(50);
        flowTimer.Tick += (timer, _) =>
        {
            var seconds = (DateTime.UtcNow - started).TotalSeconds;
            while (next < steps.Length && seconds >= steps[next].At)
            {
                var step = steps[next++];
                IsListening = step.Listening;
                Text = step.Text;
                Notify();
                LevelsChanged?.Invoke();
            }
            if (next >= steps.Length) timer.Stop();
        };
        flowTimer.Start();
    }
}
