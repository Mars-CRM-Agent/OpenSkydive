using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Voice &gt; Voices (macOS VoicePicker.swift; founder 2026-12-22: "在设置 &gt; Voice 里加「声音」选择包，列出可选的
/// Gemini 和豆包音色，可试听"): every catalog voice with its gender, provider and style, the one in use checked, and a
/// Preview button that plays its sample. Same data as the Voice menu and the agent's voice switch (VoiceOutput.cs).
/// </summary>
internal sealed partial class VoicePane
{
    readonly StackPanel voicesHost = new() { Spacing = 4 };
    readonly TextBlock voicesNote = WindowChrome.MakeGroupFooter("");
    bool scrollToVoices;
    StackPanel? voicesSection;

    UIElement BuildVoicesSection()
    {
        var section = new StackPanel { Spacing = 4 };
        section.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("VoiceOutput_Voices")));
        section.Children.Add(voicesHost);
        section.Children.Add(voicesNote);
        section.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("VoiceOutput_PickerDetail")));
        VoiceOutput.Changed += () => root.DispatcherQueue.TryEnqueue(RenderVoices);
        // `--settings-section voices` brings this section into view once its rows exist and the model cards above
        // have loaded (scripted screenshots).
        var args = Environment.GetCommandLineArgs();
        var at = Array.FindIndex(args, a => a.Equals("--settings-section", StringComparison.OrdinalIgnoreCase));
        scrollToVoices = at >= 0 && at + 1 < args.Length && args[at + 1] == "voices";
        voicesSection = section;
        VoiceOutput.Refresh();
        RenderVoices();
        return section;
    }

    void RenderVoices()
    {
        var rows = new List<UIElement>();
        foreach (var v in VoiceOutput.Voices)
        {
            var voice = v;
            var check = new FontIcon { Glyph = VoiceOutput.Name == v.Name ? "\uE73E" : "", FontSize = 12, Width = 16, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) };
            var text = new StackPanel { Spacing = 1, VerticalAlignment = VerticalAlignment.Center };
            var title = new TextBlock { Text = VoiceOutput.Title(v), FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) };
            // A panel has no automation peer, so the row's id and full name sit on its title, which UI Automation (screen
            // readers, scripted checks) finds; a click on it reaches the row's pick.
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(title, $"voicePicker.{v.Name}");
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(title, $"{VoiceOutput.Title(v)}, {VoiceOutput.Detail(v)}");
            text.Children.Add(title);
            if (v.Name.Length > 0 && VoiceOutput.Detail(v) is { } detail) text.Children.Add(WindowChrome.MakeCaption(detail, 11));
            var row = new Grid { ColumnSpacing = 10, Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.Children.Add(check);
            Grid.SetColumn(text, 1);
            row.Children.Add(text);
            if (v.Name.Length > 0)
            {
                Button? play = null;
                play = WindowChrome.MakeMacButton(Loc.T("VoiceOutput_Preview"), async () =>
                {
                    play!.IsEnabled = false;
                    voicesNote.Text = "";
                    var failed = await VoiceOutput.Preview(voice.Name);
                    play.IsEnabled = true;
                    if (failed is not null) voicesNote.Text = failed;
                });
                play.Name = $"voicePicker.preview.{v.Name}";
                play.Tapped += (_, e) => e.Handled = true; // a preview is not a pick
                Grid.SetColumn(play, 2);
                row.Children.Add(play);
            }
            row.Tapped += (_, e) => { if (e.OriginalSource is not Button) VoiceOutput.Pick(voice.Name); };
            rows.Add(row);
        }
        voicesHost.Children.Clear();
        if (rows.Count > 0) voicesHost.Children.Add(WindowChrome.MakeGroupedCard(rows, 40));
        if (scrollToVoices && rows.Count > 0 && voicesSection is { } target)
        {
            scrollToVoices = false;
            var timer = target.DispatcherQueue.CreateTimer();
            timer.Interval = TimeSpan.FromSeconds(3);
            timer.IsRepeating = false;
            timer.Tick += (_, _) => target.StartBringIntoView(new BringIntoViewOptions { VerticalAlignmentRatio = 0, AnimationDesired = false });
            timer.Start();
        }
    }
}
