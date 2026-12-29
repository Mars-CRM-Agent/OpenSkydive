using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Keeps keyboard focus off the sidebar search box when a pane is rebuilt. Removing the focused control from the
/// tree makes WinUI focus the first focusable control, the search box, which then looks opened (#85, #190).
/// </summary>
internal static class FocusGuard
{
    /// <summary>Moves focus to <paramref name="parking"/> when it currently sits inside <paramref name="host"/>.</summary>
    public static void ParkIfInside(FrameworkElement host, Control parking)
    {
        if (host.XamlRoot is not { } root) return;
        if (FocusManager.GetFocusedElement(root) is not DependencyObject focused) return;
        for (var node = focused; node != null; node = VisualTreeHelper.GetParent(node))
        {
            if (!ReferenceEquals(node, host)) continue;
            parking.Focus(FocusState.Programmatic);
            return;
        }
    }
}
