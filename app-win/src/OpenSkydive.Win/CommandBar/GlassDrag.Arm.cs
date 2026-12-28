using System.Diagnostics;
using Microsoft.UI.Dispatching;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Arming: the result card starts a drag only once the press has travelled 5 DIP (OutputCard.Drag.cs), and the window
/// then waited about 20-30 ms more for the drag look to be committed (<see cref="CommitWaitMs"/>). A slow drag thus
/// moved 51-54 ms after the cursor did (ROG run b23). Arming switches the look as soon as the press starts to travel,
/// so it is committed by the time the threshold is passed and the window moves at once. A press that ends below the
/// threshold disarms, and the look at rest comes back as after a click on the command bar.
/// </summary>
sealed partial class GlassDrag
{
    bool armed, armedCommitted;
    long armedTicks;
    int armGeneration;
    // The arm whose switch a drag took before it was committed: its commit lets that drag's window move (ROG b24: the
    // threshold came about 22 ms after the arm, before the commit, and the drag waited for a second commit).
    int armHandoff = -1;

    /// <summary>Switches to the drag look before the drag is certain; <see cref="Begin"/> or <see cref="Disarm"/> follows.</summary>
    public void Arm()
    {
        if (active || armed) return;
        armed = true;
        armedCommitted = false;
        armedTicks = Stopwatch.GetTimestamp();
        using (PressTiming.Span("ui: drag look switch (armed)")) enter();
        var gen = ++armGeneration;
        var queue = DispatcherQueue.GetForCurrentThread();
        try
        {
            compositor.RequestCommitAsync().Completed = (_, _) => queue.TryEnqueue(DispatcherQueuePriority.High, () =>
            {
                if (armed && gen == armGeneration) armedCommitted = true;
                else if (active && gen == armHandoff) Show(generation, "armed commit");
            });
        }
        catch (Exception ex) { LiquidGlass.Trace($"drag arm commit wait unavailable: {ex.Message}"); }
        LiquidGlass.Trace("drag armed: look switched before the drag threshold");
    }

    /// <summary>The press ended without becoming a drag: back to the look at rest.</summary>
    public void Disarm()
    {
        if (!armed || active) return;
        armed = false;
        LiquidGlass.Trace("drag disarmed: no drag");
        exit(false);
    }

    /// <summary>For <see cref="Begin"/>: whether the look is already switched, and whether that switch is committed.</summary>
    (bool Switched, bool Committed) TakeArm()
    {
        armHandoff = -1;
        if (!armed) return (false, false);
        armed = false;
        var committed = armedCommitted || Ms(armedTicks) >= CommitWaitMs;
        if (!committed) armHandoff = armGeneration;
        return (true, committed);
    }
}
