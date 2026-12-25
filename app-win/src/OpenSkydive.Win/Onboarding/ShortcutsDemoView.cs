using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.Foundation;
using Windows.UI;
using static OpenSkydive.Win.Onboarding.DemoParts;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// The shortcuts page demo, ported from ShortcutDemo in OnboardingShortcuts.swift: a Screenshots window, the
/// small command bar centred over it and the keycaps below. Three 4 s scenes: open the bar, talk to it, stop a
/// running task while the agent's pointer works on the window.
/// </summary>
internal sealed class ShortcutsDemoView
{
    private const double W = 480, H = 340, BarW = 340, BarH = 40, BarCentreY = 150;
    private readonly Canvas _canvas = new() { Width = W, Height = H };
    private readonly Border _bar;
    private readonly ScaleTransform _barScale = new() { CenterX = BarW / 2, CenterY = BarH / 2 };
    private readonly TextBlock _barText;
    private readonly StackPanel _meter = new() { Orientation = Orientation.Horizontal, Spacing = 2.5, VerticalAlignment = VerticalAlignment.Center };
    private readonly Canvas _agent = MakeAgentPointer();
    private readonly StackPanel _keyRow = new() { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center };
    private string _keysShown = "";

    public FrameworkElement Element { get; }

    public ShortcutsDemoView()
    {
        // Screenshots window: frame (40, 40, 400 x 190), four tiles with a caption bar under each, at 0.92.
        var tiles = new Grid { ColumnSpacing = 10, Padding = new Thickness(16) };
        uint[] hexes = [0xC9D6EA, 0xE8CFC0, 0xD3E4CF, 0xE4D8EF];
        for (var i = 0; i < hexes.Length; i++)
        {
            tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var tile = new StackPanel { Spacing = 6 };
            tile.Children.Add(new Border { Height = 70, CornerRadius = new CornerRadius(6), Background = new SolidColorBrush(WindowChrome.Hex(hexes[i])) });
            tile.Children.Add(new Border { Width = 54, Height = 6, CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(Color.FromArgb(31, 0, 0, 0)) });
            Grid.SetColumn(tile, i);
            tiles.Children.Add(tile);
        }
        var window = WelcomeDemoView.MakeMiniWindow(Loc.T("Demo_Screenshots"), 400, 190, tiles);
        window.Opacity = 0.92;
        Place(window, 40, 40);

        // Command bar (DemoBar): brand badge, text, trailing waveform or live level meter, on a dark capsule.
        _barText = new TextBlock
        {
            IsTextScaleFactorEnabled = false,
            FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.Medium, VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis, TextWrapping = TextWrapping.NoWrap
        };
        var row = new Grid { ColumnSpacing = 10 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(MakeBrandBadge(22));
        Grid.SetColumn(_barText, 1);
        row.Children.Add(_barText);
        for (var i = 0; i < 6; i++)
            _meter.Children.Add(new Border { Width = 2.5, CornerRadius = new CornerRadius(1.25), VerticalAlignment = VerticalAlignment.Center, Background = new SolidColorBrush(Color.FromArgb(204, 255, 255, 255)) });
        Grid.SetColumn(_meter, 2);
        row.Children.Add(_meter);
        _bar = new Border
        {
            Width = BarW, Height = BarH, CornerRadius = new CornerRadius(BarH / 2),
            Background = new SolidColorBrush(Color.FromArgb(235, 33, 33, 33)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(41, 255, 255, 255)), BorderThickness = new Thickness(1),
            Padding = new Thickness(12, 0, 12, 0), RenderTransform = _barScale, Child = row
        };
        Place(_bar, (W - BarW) / 2, BarCentreY - BarH / 2);
        _canvas.Children.Add(_agent);

        var keyHost = new Grid { Width = W, Height = 54 };
        keyHost.Children.Add(_keyRow);
        Place(keyHost, 0, 290 - 27);

        Element = new Border { Width = W, Height = H, Background = new SolidColorBrush(Colors.Transparent), Child = _canvas };
        Update(0, AppPrefs.Shared);
    }

    private void Place(FrameworkElement e, double x, double y)
    {
        Canvas.SetLeft(e, x);
        Canvas.SetTop(e, y);
        _canvas.Children.Add(e);
    }

    public void Update(double t, AppPrefs prefs)
    {
        var loop = t % 12.0;
        var scene = Math.Min(2, (int)(loop / 4.0));
        var local = loop - scene * 4.0;
        var fadeOut = 1 - Ramp(local, 3.4, 3.8);
        var placeholder = false;
        var listening = false;
        _barScale.ScaleX = _barScale.ScaleY = 1;
        switch (scene)
        {
            case 0:
                placeholder = true;
                _barText.Text = Loc.T("Onb_DemoBarPrompt");
                var grow = Ramp(local, 0.9, 1.2);
                _barScale.ScaleX = _barScale.ScaleY = 0.9 + 0.1 * grow;
                _bar.Opacity = grow * fadeOut;
                break;
            case 1:
                var speech = Loc.T("Demo_RenameTask");
                var typed = (int)Math.Round(speech.Length * Ramp(local, 1.2, 2.8));
                _barText.Text = typed == 0 ? Loc.T("Bar_Ears") : speech[..typed];
                listening = local < 3.1;
                _bar.Opacity = Ramp(local, 0.7, 1.0) * fadeOut;
                break;
            default:
                _barText.Text = local > 1.9 ? Loc.T("Bar_Stopped") : Loc.T("Demo_Renaming");
                _bar.Opacity = Ramp(local, 0, 0.3) * fadeOut;
                break;
        }
        _barText.Foreground = new SolidColorBrush(placeholder ? Color.FromArgb(115, 255, 255, 255) : Colors.White);
        UpdateMeter(t, listening);

        _agent.Opacity = scene == 2 ? Ramp(local, 0, 0.3) * (1 - Ramp(local, 1.8, 2.1)) : 0;
        var p = Track(local, [(0, new Point(110, 120)), (0.8, new Point(205, 120)), (1.6, new Point(300, 124)), (2.0, new Point(310, 126))]);
        Canvas.SetLeft(_agent, p.X);
        Canvas.SetTop(_agent, p.Y);

        string[] keys = scene switch
        {
            0 => ActiveHotkeys.LauncherDisplay.Split('+', StringSplitOptions.RemoveEmptyEntries),
            1 => [ActiveHotkeys.VoiceKeyLabel(prefs.VoiceKey)],
            _ => ActiveHotkeys.StopDisplay.Split('+', StringSplitOptions.RemoveEmptyEntries)
        };
        UpdateKeys(keys, scene, local);
    }

    /// Listening: SpeechInput's level scale fed a simulated voice; otherwise a still waveform glyph.
    private void UpdateMeter(double t, bool listening)
    {
        double[] still = [0.35, 0.7, 1.0, 0.6, 0.85, 0.35];
        for (var k = 0; k < 6; k++)
        {
            double level = still[k];
            if (listening)
            {
                var u = t - (5 - k) * 0.05;
                var syllable = Math.Abs(Math.Sin(u * 9.0)) * (0.6 + 0.4 * Math.Sin(u * 2.3));
                var word = Math.Max(0, Math.Sin(u * 3.1 + 0.6));
                level = 0.12 + 0.88 * Math.Min(1, 1.3 * syllable * word);
            }
            ((Border)_meter.Children[k]).Height = 3 + 13 * level;
        }
    }

    /// Keycaps as Keycap in OnboardingShortcuts.swift: modifiers go down first, the last key a beat later.
    private void UpdateKeys(string[] keys, int scene, double local)
    {
        var id = string.Join("+", keys);
        if (id != _keysShown)
        {
            _keysShown = id;
            _keyRow.Children.Clear();
            foreach (var k in keys)
                _keyRow.Children.Add(new Border
                {
                    MinWidth = 52, Height = 48, Padding = new Thickness(14, 0, 14, 0), CornerRadius = new CornerRadius(10),
                    BorderThickness = new Thickness(1), RenderTransform = new TranslateTransform(),
                    Child = new TextBlock
                    {
                        IsTextScaleFactorEnabled = false,
                        Text = k, FontSize = 17, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, Foreground = new SolidColorBrush(Colors.White),
                        HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center
                    }
                });
        }
        for (var i = 0; i < keys.Length; i++)
        {
            var late = i == keys.Length - 1 && keys.Length > 1 ? 0.2 : 0;
            var down = scene switch
            {
                0 => local > 0.6 + late && local < 1.3,
                1 => (local > 0.5 && local < 0.75) || (local > 3.0 && local < 3.2),
                _ => local > 1.6 + late && local < 2.3
            };
            var cap = (Border)_keyRow.Children[i];
            cap.Background = new SolidColorBrush(down ? Color.FromArgb(217, Ember.R, Ember.G, Ember.B) : Color.FromArgb(255, 41, 41, 41));
            cap.BorderBrush = new SolidColorBrush(Color.FromArgb((byte)(down ? 128 : 46), 255, 255, 255));
            ((TranslateTransform)cap.RenderTransform).Y = down ? 3 : 0;
        }
    }
}
