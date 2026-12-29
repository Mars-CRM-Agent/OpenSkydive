using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// Live animated 480x340 welcome demo matching OnboardingWelcome.swift
/// (C5); the shortcuts demo is ShortcutsDemoView.
/// </summary>
internal sealed class WelcomeDemoView
{
    private readonly Canvas _canvas = new() { Width = 480, Height = 340 };
    private readonly TextBlock _barText;
    private readonly Border _barPill;
    private readonly Border _statusPill;
    private readonly TextBlock _statusText;
    private readonly StackPanel _groceryItems;
    private readonly Border _agentCursor;
    private readonly Border _userCursor;

    private readonly string[] _items = [Loc.T("Demo_Bread"), Loc.T("Demo_Eggs"), Loc.T("Demo_OatMilk"), Loc.T("Demo_Lemons"), Loc.T("Demo_Basil")];
    private readonly string _task = Loc.T("Onb_DemoTask");

    public FrameworkElement Element { get; }

    public WelcomeDemoView()
    {
        Element = new Border
        {
            Width = 480,
            Height = 340,
            Background = new SolidColorBrush(Colors.Transparent),
            Child = _canvas
        };

        // Groceries window (24, 74, 240x240)
        _groceryItems = new StackPanel { Spacing = 6, Padding = new Thickness(12, 8, 12, 8) };
        var groceriesWin = MakeMiniWindow(Loc.T("Demo_Groceries"), 240, 240, _groceryItems);
        Canvas.SetLeft(groceriesWin, 24);
        Canvas.SetTop(groceriesWin, 74);
        _canvas.Children.Add(groceriesWin);

        // Notes window (214, 112, 244x196)
        var notesBody = new StackPanel { Spacing = 10, Padding = new Thickness(16, 14, 16, 14) };
        foreach (var w in new[] { 150, 196, 118, 172 })
            notesBody.Children.Add(new Border { Width = w, Height = 8, CornerRadius = new CornerRadius(4), HorizontalAlignment = HorizontalAlignment.Left, Background = new SolidColorBrush(Color.FromArgb(40, 0, 0, 0)) });
        var notesWin = MakeMiniWindow(Loc.T("Demo_Notes"), 244, 196, notesBody);
        Canvas.SetLeft(notesWin, 214);
        Canvas.SetTop(notesWin, 112);
        _canvas.Children.Add(notesWin);

        // Floating command bar (top center)
        _barText = new TextBlock { IsTextScaleFactorEnabled = false, Text = Loc.T("Onb_DemoBarPrompt"), FontSize = 12, Foreground = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center };
        _barPill = new Border
        {
            Width = 340,
            Height = 34,
            CornerRadius = new CornerRadius(17),
            Background = new SolidColorBrush(Color.FromArgb(238, 34, 34, 36)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(42, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(14, 0, 14, 0),
            Child = _barText
        };
        Canvas.SetLeft(_barPill, 70);
        Canvas.SetTop(_barPill, 20);
        _canvas.Children.Add(_barPill);

        _statusText = new TextBlock { IsTextScaleFactorEnabled = false, Text = Loc.T("Demo_Adding"), FontSize = 12, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center };
        _statusPill = new Border
        {
            Height = 30,
            CornerRadius = new CornerRadius(15),
            Background = new SolidColorBrush(Color.FromArgb(235, 33, 33, 33)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(42, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(14, 0, 14, 0),
            Opacity = 0,
            Child = _statusText
        };
        Canvas.SetLeft(_statusPill, 150);
        Canvas.SetTop(_statusPill, 22);
        _canvas.Children.Add(_statusPill);

        _userCursor = new Border { Child = DemoParts.MakeArrow(Colors.White, Colors.Black) };
        _agentCursor = new Border { Child = DemoParts.MakeAgentPointer() };
        _canvas.Children.Add(_userCursor);
        _canvas.Children.Add(_agentCursor);
        Update(0);
    }

    public void Update(double t)
    {
        var loop = t % 12.0;
        var typing = loop < 3.2;
        _barPill.Opacity = typing ? 1 : 0;
        _statusPill.Opacity = typing ? 0 : 1;

        if (typing)
        {
            var frac = Math.Clamp((loop - 0.5) / 2.2, 0, 1);
            var n = (int)Math.Round(_task.Length * frac);
            _barText.Text = n == 0 ? Loc.T("Onb_DemoBarPrompt") : _task[..n];
        }
        else
        {
            _statusText.Text = loop >= 10.0 ? Loc.T("Demo_Done") : Loc.T("Demo_Adding");
        }

        var visibleCount = loop < 4.3 ? 2 : loop < 5.8 ? 3 : loop < 8.5 ? 4 : 5;
        if (_groceryItems.Children.Count != visibleCount + 1)
        {
            _groceryItems.Children.Clear();
            for (var i = 0; i < visibleCount; i++)
            {
                var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
                row.Children.Add(new Border { Width = 12, Height = 12, CornerRadius = new CornerRadius(6), BorderBrush = new SolidColorBrush(Color.FromArgb(90, 0, 0, 0)), BorderThickness = new Thickness(1.2) });
                row.Children.Add(new TextBlock { IsTextScaleFactorEnabled = false, Text = _items[i], FontSize = 12, Foreground = new SolidColorBrush(Color.FromArgb(220, 20, 20, 20)) });
                _groceryItems.Children.Add(row);
            }
            _groceryItems.Children.Add(new TextBlock
            {
                IsTextScaleFactorEnabled = false,
                Text = "+ " + Loc.T("Demo_NewItem"),
                FontSize = 11,
                FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                Foreground = new SolidColorBrush(OnboardingWindow.Accent),
                Margin = new Thickness(0, 6, 0, 0)
            });
        }

        Canvas.SetLeft(_userCursor, 360 + 28 * Math.Sin(loop * 0.9));
        Canvas.SetTop(_userCursor, 210 + 18 * Math.Cos(loop * 0.8));
        _agentCursor.Opacity = loop is > 3.2 and < 10.8 ? 1 : 0;
        Canvas.SetLeft(_agentCursor, 120 + 20 * Math.Sin(loop * 1.4));
        Canvas.SetTop(_agentCursor, 120 + (visibleCount - 2) * 28);
    }

    internal static Border MakeMiniWindow(string title, double w, double h, UIElement body)
    {
        var grid = new Grid { Width = w, Height = h };
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(24) });
        grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        var titleRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 5, VerticalAlignment = VerticalAlignment.Center };
        foreach (var dotHex in new uint[] { 0xFF5F56, 0xFFBD2E, 0x27C93F })
            titleRow.Children.Add(new Border { Width = 7, Height = 7, CornerRadius = new CornerRadius(3.5), Background = new SolidColorBrush(WindowChrome.Hex(dotHex)) });
        titleRow.Children.Add(new TextBlock { IsTextScaleFactorEnabled = false, Text = title, FontSize = 11, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Color.FromArgb(200, 30, 30, 30)), Margin = new Thickness(6, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center });
        var bar = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(170, 232, 232, 235)),
            Padding = new Thickness(8, 0, 10, 0),
            Child = titleRow
        };
        grid.Children.Add(bar);
        Grid.SetRow((FrameworkElement)body, 1);
        grid.Children.Add(body);
        // Frosted glass, not plain transparency: what lies behind the window shows blurred through its light tint.
        var layers = new Grid { Width = w, Height = h };
        layers.Children.Add(FrostedBackdrop.Create(w, h, 10, Color.FromArgb(225, 249, 249, 250)));
        layers.Children.Add(grid);
        return new Border
        {
            CornerRadius = new CornerRadius(10),
            Child = layers
        };
    }
}
