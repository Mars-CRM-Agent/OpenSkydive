#if DEBUG
using System.Runtime.CompilerServices;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Debug builds only: <c>--crash-test [where]</c> ends the app two seconds after launch with an unhandled
/// InvalidOperationException, to check the crash report of each path (Shell/CrashReport.cs, docs/crash-symbols.md):
/// <c>thread</c> (default) a background thread; <c>queue</c> a DispatcherQueue item; <c>timer</c> a DispatcherQueueTimer
/// tick; <c>click</c> and <c>close</c> the Click and Closed handlers of a small test window shown without focus, for a UI
/// test to press its button or close it; <c>handled</c> throws one and catches it, which must leave no report.
/// </summary>
static class CrashTest
{
    static DispatcherQueueTimer? timer;
    static Window? window;

    public static void StartIfAsked(string[] args)
    {
        var i = Array.IndexOf(args, "--crash-test");
        if (i < 0) return;
        var where = i + 1 < args.Length && !args[i + 1].StartsWith("--", StringComparison.Ordinal) ? args[i + 1] : "thread";
        var queue = DispatcherQueue.GetForCurrentThread();
        timer = queue.CreateTimer();
        timer.Interval = TimeSpan.FromSeconds(2);
        timer.IsRepeating = false;
        timer.Tick += (_, _) => Run(where, queue);
        timer.Start();
    }

    static void Run(string where, DispatcherQueue queue)
    {
        CrashLog.Write($"crash test: {where}", null);
        switch (where)
        {
            case "queue": queue.TryEnqueue(Throw); break;
            case "timer": Throw(); break;
            case "click" or "close": ShowWindow(where); break;
            case "handled":
                try { Throw(); } catch (InvalidOperationException) { CrashLog.Write("crash test: handled, caught", null); }
                break;
            default: new Thread(Throw) { IsBackground = true }.Start(); break;
        }
    }

    static void ShowWindow(string where)
    {
        var button = new Button { Content = "Crash test", HorizontalAlignment = HorizontalAlignment.Stretch, VerticalAlignment = VerticalAlignment.Stretch };
        if (where == "click") button.Click += (_, _) => Throw();
        window = new Window { Title = "OpenSkydive crash test", Content = button };
        if (where == "close") window.Closed += (_, _) => Throw();
        window.AppWindow.Resize(new Windows.Graphics.SizeInt32(320, 200));
        window.AppWindow.Show(false); // shown without taking focus
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Throw() => throw new InvalidOperationException("crash test");
}
#endif
