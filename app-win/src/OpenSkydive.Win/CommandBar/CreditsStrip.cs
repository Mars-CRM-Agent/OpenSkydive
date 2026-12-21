using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Settings;
using OpenSkydive.Win.Shell;
using Windows.Foundation;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The credits strip under the command bar's status row (CreditsWatch), as the macOS CreditsStrip.swift: a 560 x 40
/// glass capsule with a ring, "45% of credits left", "Plans" (the plans dialog), a filled "Top up" capsule (checkout
/// in the browser) and a cross that hides it until the next step down (a fifth, a twentieth, used up) or purchase.
/// </summary>
public static class CreditsStrip
{
    static readonly FontFamily TextFont = new("Segoe UI Variable Text");

    /// <summary>The strip for <paramref name="share"/> of the credits left.</summary>
    public static Grid Build(double share)
    {
        var host = new Grid { Width = 560, Height = 40, CornerRadius = new CornerRadius(20), Padding = new Thickness(16, 0, 8, 0), ColumnSpacing = 8 };
        HudGlass.Dress(host, 20);
        foreach (var w in new[] { GridLength.Auto, new GridLength(1, GridUnitType.Star), GridLength.Auto, GridLength.Auto, GridLength.Auto })
            host.ColumnDefinitions.Add(new ColumnDefinition { Width = w });

        var label = new TextBlock
        {
            Text = CreditsWatch.Free ? FreeLabel(CreditsWatch.Status) : Label(share, CreditsWatch.Status.Plan == "trial"),
            FontFamily = TextFont, FontSize = 16, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis, MaxLines = 1, VerticalAlignment = VerticalAlignment.Center,
        };

        var plans = TextButton(Loc.T("Credits_Plans"), Color.FromArgb(150, 255, 255, 255), () => CreditsWatch.OpenPlans());
        HoverTip.Attach(plans, Loc.T("Credits_PlansTip"));

        var fill = new Border
        {
            Height = 28, Padding = new Thickness(14, 0, 14, 0), CornerRadius = new CornerRadius(14),
            Background = new SolidColorBrush(Colors.White),
            Opacity = CreditsWatch.Busy ? 0.6 : 1,
            Child = new TextBlock
            {
                Text = Loc.T(CreditsWatch.Free ? "Bar_SignIn" : "Credits_TopUp"), FontFamily = TextFont, FontSize = 15, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                Foreground = new SolidColorBrush(Color.FromArgb(217, 0, 0, 0)), VerticalAlignment = VerticalAlignment.Center,
            },
        };
        var topUp = ControlPalette.CreateBareButton();
        topUp.Content = fill;
        topUp.VerticalAlignment = VerticalAlignment.Center;
        topUp.Click += (_, _) => { if (CreditsWatch.Free) CreditsWatch.OpenAccount(); else CreditsWatch.TopUp(); };
        HoverTip.Attach(topUp, CreditsWatch.Free ? Loc.T("Credits_SignInTip") : TopUpTip());
        if (CreditsWatch.Free) plans.Visibility = Visibility.Collapsed; // signed out there is no plan to compare yet

        var close = TextButton("\uE711", Color.FromArgb(150, 255, 255, 255), CreditsWatch.Dismiss, glyph: true);
        HoverTip.Attach(close, Loc.T("Credits_HideTip"));

        UIElement[] cells = [Ring(share), label, plans, topUp, close];
        for (var i = 0; i < cells.Length; i++)
        {
            Grid.SetColumn((FrameworkElement)cells[i], i);
            host.Children.Add(cells[i]);
        }
        return host;
    }

    /// <summary>"45% of credits left", "45% of free trial credits left", or "Credits used up". Rounded down, so it never overstates.</summary>
    /// <summary>"120 free credits left" or "Free credits used up" (signed out; rounded down, never overstating).</summary>
    public static string FreeLabel(AccountStatus s)
    {
        var left = (int)Math.Floor(Math.Max(0, (s.FreeLimit ?? 0) - (s.FreeUsed ?? 0)));
        return left <= 0 ? Loc.T("Credits_FreeUsedUp") : string.Format(Loc.T("Credits_FreeLeft"), left);
    }

    public static string Label(double share, bool trial)
    {
        var pct = (int)Math.Floor(share * 100);
        if (pct <= 0) return Loc.T("Credits_UsedUp");
        return Loc.Format(trial ? "Credits_TrialLeft" : "Credits_Left", pct);
    }

    static string TopUpTip() =>
        CreditsWatch.TopUpPlan is { Credits: { } credits } p
            ? Loc.Format("Credits_TopUpTip", p.Name, AccountDialogs.Price(p), AccountDialogs.Credits(credits))
            : Loc.T("Credits_TopUpTipPlain");

    static Button TextButton(string text, Color color, Action onClick, bool glyph = false)
    {
        var b = ControlPalette.CreateBareButton();
        b.VerticalAlignment = VerticalAlignment.Center;
        b.Content = glyph
            ? new FontIcon { Glyph = text, FontSize = 12, Foreground = new SolidColorBrush(color), Margin = new Thickness(6, 0, 6, 0) }
            : new TextBlock { Text = text, FontFamily = TextFont, FontSize = 16, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(color) };
        b.Click += (_, _) => onClick();
        return b;
    }

    /// <summary>A 16 DIP ring: the share of credits left, drawn clockwise from the top; orange under a fifth.</summary>
    static Grid Ring(double share)
    {
        const double size = 16, stroke = 2.5, r = (size - stroke) / 2, c = size / 2;
        var ring = new Grid { Width = size, Height = size, VerticalAlignment = VerticalAlignment.Center };
        ring.Children.Add(new Ellipse { Width = size - stroke, Height = size - stroke, Stroke = new SolidColorBrush(Color.FromArgb(56, 255, 255, 255)), StrokeThickness = stroke });
        var sweep = Math.Clamp(share, 0.02, 0.999) * 2 * Math.PI;
        var end = new Point(c + r * Math.Sin(sweep), c - r * Math.Cos(sweep));
        var figure = new PathFigure { StartPoint = new Point(c, c - r) };
        figure.Segments.Add(new ArcSegment { Point = end, Size = new Size(r, r), SweepDirection = SweepDirection.Clockwise, IsLargeArc = sweep > Math.PI });
        var geometry = new PathGeometry();
        geometry.Figures.Add(figure);
        ring.Children.Add(new Microsoft.UI.Xaml.Shapes.Path
        {
            Data = geometry, StrokeThickness = stroke, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
            Stroke = new SolidColorBrush(share < 0.2 ? Color.FromArgb(255, 0xFF, 0x9F, 0x0A) : Colors.White),
        });
        return ring;
    }
}
