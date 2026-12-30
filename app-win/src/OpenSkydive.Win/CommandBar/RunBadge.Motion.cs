using System.Diagnostics;
using System.Numerics;
using Microsoft.UI.Composition;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Hosting;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Design.Motion;

namespace OpenSkydive.CommandBar;

internal sealed partial class RunBadge
{
    readonly Grid mark = new() { Width = MarkSize, Height = MarkSize };
    readonly Image ring = new() { Width = MarkSize, Height = MarkSize };
    long lastPulse;
    ScreenPoint? lastPoint;
    ScalarKeyFrameAnimation? spin;
    Vector3KeyFrameAnimation? entry;
    ShapeVisual? pointer;
    ScalarKeyFrameAnimation? tremor;

    UIElement BuildMarkVisual()
    {
        var file = Path.Combine(AppContext.BaseDirectory, "Assets", "companion-256.png");
        if (!File.Exists(file))
        {
            var fallback = Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png");
            if (File.Exists(fallback)) mark.Children.Add(new Image { Source = new BitmapImage(new Uri(fallback)) });
            return mark;
        }

        ring.Source = new BitmapImage(new Uri(file));
        mark.Children.Add(ring);
        // Cover the original white pointer even at 45 degrees. The ring has its own fixed axis.
        mark.Children.Add(new Border
        {
            Width = 28, Height = 28, CornerRadius = new CornerRadius(14),
            Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 20, 21, 22)),
        });
        var glyph = new Grid { Width = MarkSize, Height = MarkSize };
        mark.Children.Add(glyph);
        var compositor = SkydiveMotion.VisualOf(glyph).Compositor;
        var geometry = compositor.CreatePathGeometry();
        using var outline = Companion.FlightGlyph.Outline();
        geometry.Path = new CompositionPath(outline);
        var shape = compositor.CreateSpriteShape(geometry);
        shape.FillBrush = compositor.CreateColorBrush(Microsoft.UI.Colors.White);
        var visual = pointer = compositor.CreateShapeVisual();
        // Area centroid of the filled outline in the 256-unit artwork.
        float pivot = 124.7348f * (float)MarkSize / 256;
        visual.CenterPoint = new Vector3(pivot, pivot, 0);
        visual.Size = new Vector2((float)MarkSize);
        visual.Shapes.Add(shape);
        ElementCompositionPreview.SetElementChildVisual(glyph, visual);
        return mark;
    }

    static Visual Centered(UIElement element, float size)
    {
        var v = SkydiveMotion.VisualOf(element);
        v.CenterPoint = new Vector3(size / 2, size / 2, 0);
        return v;
    }

    void PrepareMotion()
    {
        if (spin is not null || pointer is null) return;
        var rotor = Centered(ring, (float)MarkSize);
        var compositor = rotor.Compositor;
        spin = compositor.CreateScalarKeyFrameAnimation();
        spin.InsertKeyFrame(0, 0);
        spin.InsertKeyFrame(1, 360, compositor.CreateLinearEasingFunction());
        spin.Duration = TimeSpan.FromSeconds(3.6);
        spin.IterationBehavior = AnimationIterationBehavior.Forever;

        Centered(mark, (float)MarkSize);
        entry = compositor.CreateVector3KeyFrameAnimation();
        entry.InsertKeyFrame(0, new Vector3(.78f, .78f, 1));
        entry.InsertKeyFrame(.6f, new Vector3(1.035f, 1.035f, 1));
        entry.InsertKeyFrame(1, Vector3.One);
        entry.Duration = TimeSpan.FromMilliseconds(290);

        tremor = compositor.CreateScalarKeyFrameAnimation();
        tremor.InsertKeyFrame(0, 0);
        tremor.InsertKeyFrame(.042f, -5);
        tremor.InsertKeyFrame(.087f, 3);
        tremor.InsertKeyFrame(.13f, -1.2f);
        tremor.InsertKeyFrame(.18f, 0);
        tremor.InsertKeyFrame(1, 0);
        tremor.Duration = TimeSpan.FromSeconds(1.8);
        tremor.IterationBehavior = AnimationIterationBehavior.Forever;
    }

    void StartMotion()
    {
        lastPoint = null;
        if (!SkydiveMotion.Enabled || pointer is null) return;
        PrepareMotion();
        SkydiveMotion.VisualOf(mark).StartAnimation("Scale", entry!);
        SkydiveMotion.VisualOf(ring).StartAnimation("RotationAngleInDegrees", spin!);
        StartPulse();
    }

    void StartPulse()
    {
        lastPulse = Stopwatch.GetTimestamp();
        pointer!.StartAnimation("RotationAngleInDegrees", tremor!);
    }

    public void Pulse(ScreenPoint point)
    {
        if (!visible || spin is null || lastPoint == point || !SkydiveMotion.Enabled) return;
        lastPoint = point;
        if (Stopwatch.GetElapsedTime(lastPulse).TotalMilliseconds % 1800 >= 350) StartPulse();
    }

    void StopMotion()
    {
        if (spin is null) return;
        var outer = SkydiveMotion.VisualOf(mark);
        var rotor = SkydiveMotion.VisualOf(ring);
        outer.StopAnimation("Scale");
        outer.Scale = Vector3.One;
        rotor.StopAnimation("RotationAngleInDegrees");
        rotor.RotationAngleInDegrees = 0;
        pointer!.StopAnimation("RotationAngleInDegrees");
        pointer.RotationAngleInDegrees = 0;
    }

    static void BindStopMotion(Button button, Grid face)
    {
        void Scale(float to)
        {
            Centered(face, 28);
            SkydiveMotion.Animate(face, "Scale.X", to, SkydiveMotion.Hover);
            SkydiveMotion.Animate(face, "Scale.Y", to, SkydiveMotion.Hover);
        }
        button.PointerEntered += (_, _) => Scale(1.075f);
        button.PointerExited += (_, _) => Scale(1);
        button.PointerCaptureLost += (_, _) => Scale(1);
    }
}
