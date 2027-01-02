using System.Numerics;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI.Composition;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>The desktop copy's outline, and the look of a tray-icon flight (<see cref="PanelFlight"/>).</summary>
sealed partial class LiquidLayer
{
    readonly CompositionGeometricClip desktopClip;
    readonly CompositionRoundedRectangleGeometry capsule;
    readonly CompositionPathGeometry group;

    /// <summary>
    /// Clips the desktop copy to the glass. The copy is opaque and a few frames behind the desktop, so wherever it shows
    /// outside the glass, a change behind the bar appears late in a band around it. The clip is in DIPs, while the window
    /// region and <see cref="HudGlass.Shapes"/> are in physical pixels.
    /// </summary>
    void ClipDesktop(IReadOnlyList<(Rect Rect, float Radius)> shapes, double rasterScale)
    {
        var dip = (float)(1 / rasterScale);
        // One pixel past the shape: the live blur under the copy has the shape's own outline, and without this it shows
        // through the rim's outer pixel as a light line around the glass.
        (Vector2 Offset, Vector2 Size, float Radius) Outline((Rect Rect, float Radius) shape)
        {
            var (r, radius) = shape;
            return (new Vector2((float)r.X - 1, (float)r.Y - 1) * dip,
                new Vector2((float)r.Width + 2, (float)r.Height + 2) * dip, (radius + 1) * dip);
        }

        // A single shape resizes one geometry instead of building a path per frame.
        if (shapes.Count == 1)
        {
            var (offset, size, radius) = Outline(shapes[0]);
            capsule.Offset = offset;
            capsule.Size = size;
            capsule.CornerRadius = new Vector2(radius);
            desktopClip.Geometry = capsule;
            return;
        }

        var paths = new CanvasGeometry[shapes.Count];
        try
        {
            for (var i = 0; i < shapes.Count; i++)
            {
                var (offset, size, radius) = Outline(shapes[i]);
                paths[i] = CanvasGeometry.CreateRoundedRectangle(null, offset.X, offset.Y, size.X, size.Y, radius, radius);
            }
            // Overlapping menu and capsule outlines must not punch holes in one another.
            using var outline = CanvasGeometry.CreateGroup(null, paths, CanvasFilledRegionDetermination.Winding);
            group.Path = new CompositionPath(outline);
            desktopClip.Geometry = group;
        }
        finally { foreach (var path in paths) path?.Dispose(); }
    }

    /// <summary>
    /// While the bar flies to or from its tray icon the live blur shows, as in a drag: a copy of the desktop trails a
    /// moving window. The window has no region then, or the tray glyph, which lies outside every glass shape, is cut off.
    /// </summary>
    public void SetFlight(bool active)
    {
        if (reverted || target.Flying == active) return;
        target.Flying = active;
        target.Landed = !active;
        if (active)
        {
            DragLook?.Invoke();
            sprite.IsVisible = false;
            HudGlass.SetSuspended(content, true);
            regionKey = "flight";
            SetWindowRgn(hwnd, 0, false);
            // Stopped here, not only by the reconcile below, so that the end of the flight always brings a new first frame.
            target.Source?.SetActive(false, park: true);
        }
        else if (!dragging) resuming = true; // the glass comes back with the first frame from the new place
        DesktopFeed.RequestReconcile();
    }
}
