using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace OpenSkydive.Design.Controls;

/// <summary>
/// Capsule corners for a Border, the Windows counterpart of SwiftUI's Capsule().
/// WinUI clamps an oversized CornerRadius per axis, so CornerRadius(999) on a wide, short Border draws an
/// ellipse; a capsule needs the radius to be exactly half the rendered height, kept in step with layout.
/// </summary>
public static class Capsule
{
    public static Border Apply(Border border)
    {
        border.SizeChanged += (_, e) => border.CornerRadius = new CornerRadius(e.NewSize.Height / 2);
        return border;
    }
}
