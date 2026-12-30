using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

public sealed partial class HudView
{
    const double CompactWidth = 400, FullWidth = 560, ToolbarSpace = 48;
    internal const double HostWidth = FullWidth + 40, HostHeight = 88 + ToolbarSpace;
    internal double PanelWidth => statusLayer.Visibility == Visibility.Visible || board.Items.Count > 0 || CreditsWatch.Left is not null
        ? HostWidth : CompactWidth + 40;
    double toolbarProgress;
    bool toolbarOpen;
    readonly CompositeTransform toolbarTransform = new() { CenterX = FullWidth / 2, CenterY = 20 };
    readonly TranslateTransform barOffset = new(), creditsOffset = new(), tasksOffset = new();
    TimeSpan? lastToolbarFrame;
    bool animatingToolbar;
    double edgeX, edgeY;

    internal Func<bool>? CanAnimateToolbar { get; set; }
    internal Action? ToolbarTransformChanged { get; set; }
    internal double BaseHeight => 88 + (statusLayer.Visibility == Visibility.Visible ? ToolbarSpace : 0);

    void RefreshBarLayout()
    {
        // Consent replaces the controls. Its buttons must be available immediately.
        var required = model.Consent is not null || agentMenuOpen || voiceMenuOpen;
        var show = required || AppPrefs.Shared.ShowBarTools;
        if (show == toolbarOpen && !double.IsNaN(barHost.Width) && !(required && animatingToolbar)) return;

        toolbarOpen = show;
        if (required || CanAnimateToolbar?.Invoke() != true || !SkydiveMotion.Enabled)
        {
            StopToolbarMotion();
            toolbarProgress = show ? 1 : 0;
        }
        else if (!animatingToolbar)
        {
            // A second toggle reverses the same timeline at its current position.
            animatingToolbar = true;
            lastToolbarFrame = null;
            CompositionTarget.Rendering += AdvanceToolbar;
        }
        ApplyToolbarLayout();
    }

    void AdvanceToolbar(object? sender, object e)
    {
        var now = ((RenderingEventArgs)e).RenderingTime;
        // Keep the start of the reveal even after a late frame.
        var dt = lastToolbarFrame is { } last ? Math.Clamp((now - last).TotalSeconds, 0, 1 / 36.0) : 1 / 60.0;
        lastToolbarFrame = now;
        var target = toolbarOpen ? 1d : 0d;
        toolbarProgress = CanAnimateToolbar?.Invoke() == true
            ? Math.Clamp(toolbarProgress + dt / (toolbarOpen ? 0.32 : -0.26), 0, 1)
            : target;
        if (toolbarProgress == target) StopToolbarMotion();
        ApplyToolbarLayout();
        if (!animatingToolbar) onLayoutChanged();
        // After the width settles only the transform moves, so LayoutUpdated no longer follows the glass.
        else if (barHost.Width == FullWidth) ToolbarTransformChanged?.Invoke();
    }

    internal void StopToolbarMotion()
    {
        if (!animatingToolbar) return;
        CompositionTarget.Rendering -= AdvanceToolbar;
        animatingToolbar = false;
        edgeX = edgeY = 0;
    }

    internal void OffsetToolbarStart(double x, double y)
    {
        if (!animatingToolbar || toolbarProgress != 0) return;
        (edgeX, edgeY) = (x, y);
        barOffset.X = x;
        barOffset.Y = y;
    }

    void ApplyToolbarLayout()
    {
        // Keep the row in the stack through the last closing frame.
        var p = Smooth(toolbarProgress / 0.84);
        var reserve = animatingToolbar || toolbarOpen;
        statusLayer.Visibility = reserve ? Visibility.Visible : Visibility.Collapsed;
        barHost.Width = CompactWidth + (FullWidth - CompactWidth) * p;
        barOffset.X = edgeX * (1 - p);
        barOffset.Y = edgeY * (1 - p);

        // Give existing rows a head start to make room, then reveal the controls together.
        var gap = reserve ? -ToolbarSpace * (1 - Smooth(toolbarProgress / 0.42)) : 0;
        creditsOffset.Y = tasksOffset.Y = gap;
        var reveal = Smooth((toolbarProgress - 0.26) / 0.74);
        statusLayer.Opacity = reveal;
        statusLayer.IsHitTestVisible = toolbarOpen && reveal >= 0.9;
        toolbarTransform.ScaleX = toolbarTransform.ScaleY = 0.84 + 0.16 * reveal;
        toolbarTransform.TranslateY = -10 * (1 - reveal);
    }

    static double Smooth(double t)
    {
        t = Math.Clamp(t, 0, 1);
        return t * t * (3 - 2 * t);
    }

    void RefreshTasks()
    {
        var items = board.Items;
        var now = DateTime.UtcNow;
        var show = Math.Min(items.Count, TaskBoard.MaxRows);
        var key = string.Join("\u001f", items.Take(show).Select(i => $"{i.Agent}|{i.Line}|{TaskElapsed(i, now)}"))
            + "\u001f" + items.Count + Loc.T("Bar_Done");
        if (key == tasksKey) return;
        tasksKey = key;
        taskRows.Children.Clear();
        taskRows.Visibility = items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        for (var i = 0; i < show; i++)
            taskRows.Children.Add(MakeTaskRow(items[i], now));
        if (items.Count > TaskBoard.MaxRows)
            taskRows.Children.Add(MakePill("\uE712", Loc.Format("Bar_MoreRunning", items.Count - TaskBoard.MaxRows), maxWidth: 560));
    }
}
