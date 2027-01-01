using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Onboarding;

/// <summary>
/// The first-task page's second part: after the one example, the user does one task of their own in an app they
/// use. A field takes the task; three fill-in templates start it with an app's name and leave the step to the user.
/// The run's real end (the service's final event) decides success. Mirrors the macOS
/// app/Sources/OpenSkydive/OnboardingOwnTask.swift.
/// </summary>
internal sealed partial class OnboardingVoicePage
{
    private bool _runOwn;
    private string? _lastOwnTask;
    private bool _lastOwnTyped;
    private TextBox? _ownBox;

    /// <summary>The own task's last outcome on this page: null until one ends.</summary>
    internal bool? OwnSucceeded { get; private set; }

    private StackPanel BuildOwnTaskSection(OnboardingFit fit)
    {
        var section = fit.Set(new StackPanel { Margin = new Thickness(0, 8, 0, 0) }, s => s.Spacing = fit.Of(10, 6));
        section.Children.Add(new TextBlock
        {
            Text = Loc.T("Onb_OwnTaskPrompt"), FontSize = 13, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White), TextWrapping = TextWrapping.Wrap
        });

        var box = new TextBox
        {
            PlaceholderText = Loc.T("Onb_VoiceTypePlaceholder"), FontSize = 14,
            VerticalAlignment = VerticalAlignment.Center, UseSystemFocusVisuals = false
        };
        AutomationProperties.SetAutomationId(box, "onboarding.ownTask.field");
        box.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) SubmitOwnTask(); };
        _ownBox = box;
        var send = OnboardingWindow.MakeActionPill(Loc.T("Account_Send"), SubmitOwnTask);
        AutomationProperties.SetAutomationId(send, "onboarding.ownTask.run");
        var field = new Grid { ColumnSpacing = 8 };
        field.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        field.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        field.Children.Add(box);
        Grid.SetColumn(send, 1);
        field.Children.Add(send);
        section.Children.Add(field);

        var chips = new WrapRow { Spacing = 8 };
        foreach (var (name, start) in new[]
                 {
                     ("Onb_OwnTplWeChat", "Onb_OwnTplWeChatStart"),
                     ("Onb_OwnTplFolder", "Onb_OwnTplFolderStart"),
                     ("Onb_OwnTplExcel", "Onb_OwnTplExcelStart")
                 })
        {
            chips.Children.Add(MakeTemplateChip(Loc.T(name), Loc.T(start)));
        }
        section.Children.Add(chips);
        return section;
    }

    private Button MakeTemplateChip(string name, string start)
    {
        var chip = new Button
        {
            Content = new TextBlock { Text = name, FontSize = 12, Foreground = new SolidColorBrush(Colors.White) },
            CornerRadius = new CornerRadius(13),
            MinHeight = 26,
            Padding = new Thickness(10, 2, 10, 2),
            Background = new SolidColorBrush(Color.FromArgb(26, 255, 255, 255)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(36, 255, 255, 255)),
            BorderThickness = new Thickness(1),
            UseSystemFocusVisuals = false
        };
        chip.Click += (_, _) =>
        {
            if (_ownBox is null) return;
            _ownBox.Text = start;
            _ownBox.Focus(FocusState.Programmatic);
            _ownBox.SelectionStart = _ownBox.Text.Length;
        };
        return chip;
    }

    private void SubmitOwnTask()
    {
        var text = _ownBox?.Text.Trim() ?? "";
        if (text.Length == 0) return;
        _ = RunPromptAsync(text, own: true, typed: true);
    }
}
