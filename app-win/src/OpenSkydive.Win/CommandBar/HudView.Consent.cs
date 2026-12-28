using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The payment question in the command bar (docs/payment-consent.md), as macOS ConsentBar.swift: while the service
/// holds a payment step, the input field's place shows the sentence that is also spoken, and the Voice and Agent
/// capsules become Agree and Decline. Nothing else in the bar moves.
/// </summary>
public sealed partial class HudView
{
    readonly TextBlock consentNotice = new()
    {
        FontFamily = new FontFamily("Segoe UI Variable Text"),
        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        Foreground = new SolidColorBrush(Colors.White),
        TextWrapping = TextWrapping.Wrap,
        MaxLines = 2,
        VerticalAlignment = VerticalAlignment.Center,
        Visibility = Visibility.Collapsed,
    };
    readonly Grid consentButtons;
    PaymentConsent? shownConsent; // what consentNotice shows now
    // The bar always draws dark glass, but over a light wallpaper or a white window the glass turns pale and white text
    // on it falls to about 3:1. While a question waits, the question line and Decline get a dark fill over the glass, so
    // a payment or deletion question reads at well over 4.5:1 whatever is behind it (macOS consentBacking).
    static readonly Color Backing = Color.FromArgb(219, 41, 41, 41);
    static readonly Color AgreeEdge = Color.FromArgb(41, 0, 0, 0); // black at 16%, as macOS agreeEdge
    readonly Border barBacking = new() { CornerRadius = new CornerRadius(28), Background = new SolidColorBrush(Backing), Visibility = Visibility.Collapsed, IsHitTestVisible = false };
    Border? declineBacking;

    void RefreshConsent()
    {
        var held = model.Consent;
        consentNotice.Visibility = held is null ? Visibility.Collapsed : Visibility.Visible;
        consentButtons.Visibility = held is null ? Visibility.Collapsed : Visibility.Visible;
        idleCapsules.Visibility = held is null ? Visibility.Visible : Visibility.Collapsed;
        var backed = held is not null ? Visibility.Visible : Visibility.Collapsed;
        barBacking.Visibility = backed;
        if (declineBacking is not null) declineBacking.Visibility = backed;
        if (held is null) { stepSeconds.Visibility = Visibility.Collapsed; return; }
        SetVoiceMenuOpen(false);
        SetAgentMenuOpen(false);
        typingStack.Visibility = listeningRow.Visibility = Visibility.Collapsed;
        if (agreeLabel is not null) agreeLabel.Text = Loc.T(held.Step is null ? "Consent_Agree" : "Consent_Pay");
        if (held.Step is { } step) { ShowAmountStep(step); return; }
        stepTimer?.Stop();
        stepSeconds.Visibility = Visibility.Collapsed;
        consentNotice.Margin = new Thickness(0);
        if (shownConsent == held) return;
        shownConsent = held;
        if (held.ButtonsOnly)
        {
            // Spoken answers are off: the question in the smaller type, and under it what to do (macOS ConsentNotice).
            // One line when it fits, else two smaller ones: the amount and the payee are never cut, the hint never pushed out.
            consentNotice.Text = held.Text;
            consentNotice.FontSize = 14;
            consentNotice.MaxLines = 1;
            consentNotice.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
            var fits = consentNotice.DesiredSize.Width <= 560 - 22 - 8 - 38 - 12 - (model.IsListening ? 60 : 0);
            consentNotice.Inlines.Clear();
            consentNotice.FontSize = fits ? 14 : 12.5;
            consentNotice.MaxLines = fits ? 2 : 3;
            consentNotice.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = held.Text });
            consentNotice.Inlines.Add(new Microsoft.UI.Xaml.Documents.LineBreak());
            consentNotice.Inlines.Add(new Microsoft.UI.Xaml.Documents.Run { Text = string.Format(Loc.T("Consent_ButtonsOnly"), Loc.T("Consent_Agree"), Loc.T("Consent_Decline")), FontSize = 12, FontWeight = Microsoft.UI.Text.FontWeights.Medium, Foreground = new SolidColorBrush(Color.FromArgb(217, 255, 255, 255)) });
            return;
        }
        consentNotice.Inlines.Clear();
        consentNotice.Text = held.Text;
        consentNotice.MaxLines = 2;
        // One line in the field's type; a longer question takes two smaller lines, so the amount is never cut.
        consentNotice.FontSize = 17;
        consentNotice.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
        var room = 560 - 22 - 8 - 38 - 12 - (model.IsListening ? 60 : 0);
        consentNotice.FontSize = consentNotice.DesiredSize.Width <= room ? 17 : 14;
    }

    /// <summary>Two equal capsules. Agree is the one light capsule in the row; Decline keeps the bar's dark glass.</summary>
    Grid MakeConsentButtons()
    {
        var grid = new Grid { ColumnSpacing = 8, Visibility = Visibility.Collapsed };
        for (var i = 0; i < 2; i++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var agree = MakeConsentButton("\uE73E", "Consent_Agree", "Consent_AgreeHelp", light: true, () => model.AnswerConsent(true), out _, out agreeLabel);
        var decline = MakeConsentButton("\uE711", "Consent_Decline", "Consent_DeclineHelp", light: false, () => model.AnswerConsent(false), out declineBacking, out _);
        Grid.SetColumn(decline, 1);
        grid.Children.Add(agree);
        grid.Children.Add(decline);
        return grid;
    }

    static Button MakeConsentButton(string glyph, string title, string help, bool light, Action click, out Border? backing, out TextBlock label)
    {
        backing = null;
        var ink = new SolidColorBrush(light ? Color.FromArgb(224, 0, 0, 0) : Colors.White);
        var host = new Grid { Height = 40, CornerRadius = new CornerRadius(20) };
        if (light)
        {
            host.Background = new SolidColorBrush(Colors.White);
            HudGlass.Register(host, 20); // the window shows only registered shapes; without this the capsule is cut off
            // A faint inner edge, so the white capsule keeps its shape over a white window (macOS agreeEdge).
            host.Children.Add(new Border { CornerRadius = new CornerRadius(20), BorderThickness = new Thickness(1), BorderBrush = new SolidColorBrush(AgreeEdge), IsHitTestVisible = false });
        }
        else
        {
            HudGlass.Dress(host, 20);
            host.Children.Add(backing = new Border { CornerRadius = new CornerRadius(20), Background = new SolidColorBrush(Backing), Visibility = Visibility.Collapsed, IsHitTestVisible = false });
        }
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
        row.Children.Add(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = ink });
        row.Children.Add(label = new TextBlock
        {
            Text = Loc.T(title),
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = ink,
            VerticalAlignment = VerticalAlignment.Center,
        });
        // A long translation shrinks to fit rather than being cut.
        host.Children.Add(new Viewbox { Child = row, StretchDirection = StretchDirection.DownOnly, Margin = new Thickness(16, 0, 16, 0) });
        var button = ControlPalette.CreateBareButton();
        button.HorizontalAlignment = HorizontalAlignment.Stretch;
        button.HorizontalContentAlignment = HorizontalAlignment.Stretch;
        button.Height = 40;
        button.Content = host;
        button.IsTabStop = false; // Enter and Space in the bar never agree
        button.Click += (_, _) => click();
        AutomationProperties.SetName(button, Loc.T(title));
        AutomationProperties.SetAutomationId(button, title);
        HoverTip.Attach(button, Loc.T(help));
        return button;
    }
}
