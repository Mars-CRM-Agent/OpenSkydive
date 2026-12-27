using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The second step of a payment agreed to by voice (src/consent/step.js), as macOS ConsentStep.swift: the question line
/// shows the amount large, then the hint and the seconds left; Agree reads Pay. Nothing is read aloud here: the question
/// already named the amount, and its echo must never answer.
/// </summary>
public sealed partial class HudView
{
    TextBlock? agreeLabel;
    readonly TextBlock stepSeconds = new()
    {
        FontFamily = new FontFamily("Segoe UI Variable Text"),
        FontSize = 13,
        FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        Foreground = new SolidColorBrush(Windows.UI.Color.FromArgb(217, 255, 255, 255)),
        VerticalAlignment = VerticalAlignment.Center,
        HorizontalAlignment = HorizontalAlignment.Right,
        Visibility = Visibility.Collapsed,
    };
    DispatcherTimer? stepTimer;

    void ShowAmountStep(AmountStep step)
    {
        var left = Math.Max(0, (int)Math.Ceiling((step.Until - DateTime.UtcNow).TotalSeconds));
        consentNotice.Inlines.Clear();
        consentNotice.FontSize = 13;
        consentNotice.Margin = new Thickness(0, 0, 56, 0); // room for the seconds on the right
        consentNotice.Inlines.Add(new Run { Text = step.Amount ?? Loc.T("Consent_CheckAmount"), FontSize = step.Amount is null ? 15 : 22, FontWeight = Microsoft.UI.Text.FontWeights.Bold });
        consentNotice.Inlines.Add(new Run { Text = "   " + Hint(step), Foreground = new SolidColorBrush(Microsoft.UI.Colors.White) }); // white like the question line
        // The seconds sit at the right end of the line, as on macOS.
        stepSeconds.Text = string.Format(Loc.T("Consent_Seconds"), left);
        stepSeconds.Visibility = Visibility.Visible;
        if (stepTimer is null)
        {
            stepTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            stepTimer.Tick += (_, _) => { if (model.Consent?.Step is { } s) ShowAmountStep(s); else stepTimer.Stop(); };
        }
        if (!stepTimer.IsEnabled) stepTimer.Start();
    }

    static string Hint(AmountStep step) => step.Retry switch
    {
        "different" => Loc.T("Consent_StepDifferent"),
        "unclear" or "alone" or "early" => Loc.T("Consent_StepOnlyAmount"),
        "click" => Loc.T("Consent_StepClick"),
        _ => Loc.T(step.Voice ? "Consent_StepSay" : "Consent_StepClick"),
    };
}
