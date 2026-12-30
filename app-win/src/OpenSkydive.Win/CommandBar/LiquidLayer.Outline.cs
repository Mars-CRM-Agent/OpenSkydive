using System.Numerics;
using Microsoft.Graphics.Canvas.Geometry;
using Microsoft.UI.Composition;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

sealed partial class LiquidLayer
{
    readonly CompositionGeometricClip desktopClip;
    readonly CompositionRoundedRectangleGeometry capsule;
    readonly CompositionPathGeometry group;
    bool flying;

    // The desktop feed is a separate, opaque visual behind XAML. Its clip is in DIPs,
    // unlike the HWND region and HudGlass.Shapes, which are in physical pixels.
    void ClipDesktop(IReadOnlyList<(Rect Rect, float Radius)> shapes, double rasterScale)
    {
        var dip = (float)(1 / rasterScale);
        // Keep the previous frame out of the anti-aliased outer pixel of the rim.
        (Vector2 Offset, Vector2 Size, float Radius) Outline((Rect Rect, float Radius) shape)
        {
            var (r, radius) = shape;
            var inset = Math.Min(1f, radius / 2);
            return (new Vector2((float)r.X + inset, (float)r.Y + inset) * dip,
                new Vector2((float)r.Width - 2 * inset, (float)r.Height - 2 * inset) * dip, (radius - inset) * dip);
        }

        // In compact mode resize the same compositor geometry without building a path per frame.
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

    public void SetFlight(bool active)
    {
        if (reverted || flying == active) return;
        flying = active;
        if (active)
        {
            target.Paused = true;
            DragLook?.Invoke();
            sprite.IsVisible = false;
            HudGlass.SetSuspended(content, true);
            // The tray glyph must stay visible even when there are no glass shapes left.
            regionKey = "flight";
            SetWindowRgn(hwnd, 0, false);
            DesktopFeed.RequestReconcile();
        }
        else if (!dragging)
        {
            // The last captured frame belongs to the departure point.
            resuming = true;
            target.Paused = false;
            DesktopFeed.RequestReconcile();
        }
    }
}
