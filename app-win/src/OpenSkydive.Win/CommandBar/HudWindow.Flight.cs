using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The command bar's tray-icon flight (<see cref="PanelFlight"/>): the bar's content scales about its centre under
/// the user's bar scale, and the companion glyph (44 DIP, unscaled, as macOS FlightEffect) sits on that centre
/// and gives way to the bar as the morph runs.
/// </summary>
public sealed partial class HudWindow
{
    readonly ScaleTransform flightScale = new();
    Image? flightGlyph;

    PanelFlight SetUpFlight()
    {
        flightGlyph = new Image
        {
            Width = 44,
            Height = 44,
            Source = new BitmapImage(new Uri(System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "companion-256.png"))),
            IsHitTestVisible = false,
            Visibility = Visibility.Collapsed,
        };
        scaleHost.Children.Add(flightGlyph);
        // Each flight step moves the window; the desktop copy under the glass moves in the same frame, or it trails
        // the window by up to a 33 ms tick and the bar smears the desktop as it flies.
        return new PanelFlight(FlightLook, (x, y) =>
        {
            HudWin32.SetWindowPos(hwnd, 0, x, y, 0, 0,
                HudWin32.SWP_NOSIZE | HudWin32.SWP_NOZORDER | HudWin32.SWP_NOACTIVATE);
            backdrop.Follow();
        });
    }

    /// <summary>
    /// A tray-icon click: opens the bar out of the icon, or folds it back into the icon. A click that closed the bar
    /// (it lost the foreground to the taskbar just before) is not read as a request to open it again.
    /// </summary>
    public void ToggleFromIcon((int X, int Y)? anchor)
    {
        if (visible) { flight.Retarget(anchor); Hide(); return; }
        if (flight.IsLanding || DateTime.UtcNow - flight.LandedAt < TimeSpan.FromMilliseconds(350)) return;
        Show(takeKey: true, anchor, listen: AppPrefs.Shared.IconClickListens);
    }

    void FlightLook(double scale, double morph, double opacity)
    {
        var w = view.ActualWidth > 0 ? view.ActualWidth : view.Width;
        var h = view.ActualHeight > 0 ? view.ActualHeight : 136;
        flightScale.CenterX = w / 2;
        flightScale.CenterY = flight.IsFolding ? 44 : h / 2;
        flightScale.ScaleX = flightScale.ScaleY = scale;
        if (view.IsHitTestVisible == flight.IsFolding) view.IsHitTestVisible = !flight.IsFolding;
        view.Opacity = Ramp(morph, 0.35, 0.85);
        scaleHost.Opacity = opacity;
        if (flightGlyph is { } glyph)
        {
            glyph.Visibility = !flight.IsFolding && morph < 1 ? Visibility.Visible : Visibility.Collapsed;
            glyph.Opacity = 1 - Ramp(morph, 0.2, 0.6);
            Canvas.SetLeft(glyph, w / 2 * this.scale - glyph.Width / 2);
            Canvas.SetTop(glyph, h / 2 * this.scale - glyph.Height / 2);
        }
        // A render transform does not raise LayoutUpdated: keep the blurred backdrop inside the shrinking shapes.
        UpdateBackdropShapes();
    }

    /// <summary>0 below <paramref name="a"/>, 1 above <paramref name="b"/>, smoothstep in between.</summary>
    static double Ramp(double x, double a, double b)
    {
        var t = Math.Clamp((x - a) / (b - a), 0, 1);
        return t * t * (3 - 2 * t);
    }
}
