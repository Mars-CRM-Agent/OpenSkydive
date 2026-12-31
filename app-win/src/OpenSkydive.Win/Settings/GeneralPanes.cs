using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Builds the General and Shortcuts settings panes (Voice is VoicePane) using macOS-parity neutral switches,
/// borderless popup buttons, ticked grey sliders, and verbatim hints (W3, W5).
/// </summary>
internal static class GeneralPanes
{
    public static UIElement BuildGeneral(UpdateCheck updates, Action openSupport, Action<double> applyScale)
    {
        var prefs = AppPrefs.Shared;
        var root = new StackPanel { Spacing = 4 };

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_AppSection")));
        var startupSwitch = WindowChrome.MakeMacSwitch(prefs.StartAtLogin || StartupRegistrar.IsEnabled(), on =>
        {
            prefs.StartAtLogin = on;
            StartupRegistrar.Apply(on);
            prefs.Save();
        });

        string[] langCodes = ["", "en-US", "zh-Hans", "zh-Hant"];
        string[] langLabels = [Loc.T("Lang_System"), "English", "简体中文", "繁體中文"];
        var relaunchNote = WindowChrome.MakeGroupFooter(Loc.T("General_LanguageNote"));
        var langPopup = WindowChrome.MakeMacPopup(langLabels, Math.Max(0, Array.IndexOf(langCodes, prefs.Language)), i =>
        {
            prefs.Language = langCodes[i];
            prefs.Save();
            relaunchNote.Text = Loc.T("General_LanguageRelaunch");
        });

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_StartAtLogin"), startupSwitch),
            WindowChrome.MakeLabeledRow(Loc.T("General_Language"), langPopup)
        ]));
        root.Children.Add(relaunchNote);

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Updates_Section")));
        var autoSwitch = WindowChrome.MakeMacSwitch(prefs.AutoDownloadUpdates, on =>
        {
            prefs.AutoDownloadUpdates = on;
            prefs.Save();
            updates.OnAutoDownloadToggled(on);
        });
        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Updates_AutoDownload"), autoSwitch),
            BuildUpdateStatusRow(updates)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Updates_AutoDownloadNote")));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_BehaviorSection")));

        var pctText = new TextBlock
        {
            Text = $"{Math.Round(prefs.HudScale * 100)}%",
            Width = 40,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary)
        };
        var slider = WindowChrome.MakeMacSlider(0.7, 1.6, 0.1, prefs.HudScale, enabled: true, v =>
        {
            var clamped = AppPrefs.ClampScale(v);
            pctText.Text = $"{Math.Round(clamped * 100)}%";
            prefs.HudScale = clamped;
            prefs.Save();
            applyScale(clamped);
        });
        var scaleRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        scaleRow.Children.Add(slider);
        scaleRow.Children.Add(pctText);

        var secondsText = new TextBlock
        {
            Text = Loc.Format("General_MessageSecondsValue", prefs.MessageSeconds),
            Width = 40,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = new SolidColorBrush(WindowChrome.TextSecondary)
        };
        var secondsSlider = WindowChrome.MakeMacSlider(2, 60, 1, prefs.MessageSeconds, enabled: true, v =>
        {
            var seconds = Math.Clamp((int)Math.Round(v), 2, 60);
            secondsText.Text = Loc.Format("General_MessageSecondsValue", seconds);
            if (seconds == prefs.MessageSeconds) return;
            prefs.MessageSeconds = seconds;
            prefs.Save();
        }, ticks: false);
        var secondsRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        secondsRow.Children.Add(secondsSlider);
        secondsRow.Children.Add(secondsText);

        var atBar = WindowChrome.MakeMacSwitch(prefs.ResultsAtBar, on => { prefs.ResultsAtBar = on; prefs.Save(); });
        var mouseSlider = WindowChrome.MakeMacSlider(0.5, 2.0, 0.15, 1.0, enabled: false, null);

        var resetPlace = WindowChrome.MakeMacButton(Loc.T("General_BarReset"), () => OpenSkydive.CommandBar.HudPlacement.Move(OpenSkydive.CommandBar.BarMove.Default));
        var lockSwitch = WindowChrome.MakeMacSwitch(prefs.BarLocked, on => { prefs.BarLocked = on; prefs.Save(); });
        var barTools = WindowChrome.MakeMacSwitch(prefs.ShowBarTools, on => { prefs.ShowBarTools = on; prefs.Save(); });
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(barTools, Loc.T("General_BarTools"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(resetPlace, Loc.T("General_BarReset"));
        Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(lockSwitch, Loc.T("General_BarLock"));
        // The bar menu can change both switches while Settings is open.
        void OnPrefs() => lockSwitch.DispatcherQueue.TryEnqueue(() =>
        {
            lockSwitch.Show(prefs.BarLocked);
            barTools.Show(prefs.ShowBarTools);
        });
        lockSwitch.Loaded += (_, _) => { prefs.Changed -= OnPrefs; prefs.Changed += OnPrefs; OnPrefs(); };
        lockSwitch.Unloaded += (_, _) => prefs.Changed -= OnPrefs;

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_BarSize"), scaleRow, Loc.T("General_BarSizeHint")),
            WindowChrome.MakeLabeledRow(Loc.T("General_BarTools"), barTools),
            WindowChrome.MakeLabeledRow(Loc.T("General_BarPosition"), resetPlace),
            WindowChrome.MakeLabeledRow(Loc.T("General_BarLock"), lockSwitch, Loc.T("General_BarLockHint")),
            WindowChrome.MakeLabeledRow(Loc.T("General_MessageSeconds"), secondsRow, Loc.T("General_MessageSecondsHint")),
            WindowChrome.MakeLabeledRow(Loc.T("General_ResultsAtBar"), atBar, Loc.T("General_ResultsAtBarHint")),
            WindowChrome.MakeLabeledRow(Loc.T("General_MouseSpeed"), mouseSlider)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("General_MouseSpeedNote")));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("General_HelpSection")));
        var supportBtn = WindowChrome.MakeMacButton(Loc.T("Menu_ContactSupport"), openSupport);
        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("General_HelpPrompt"), supportBtn)
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("General_HelpDetail")));
        return root;
    }

    private static UIElement BuildUpdateStatusRow(UpdateCheck updates)
    {
        var rel = updates.Release;
        switch (updates.Stage)
        {
            case UpdateStage.Ready when rel != null:
                var restartBtn = WindowChrome.MakeMacButton(Loc.T("Update_InstallAndRestart"), updates.InstallAndRestart);
                restartBtn.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 10, 132, 255));
                restartBtn.Foreground = new SolidColorBrush(Microsoft.UI.Colors.White);
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_ReadyDetail", rel.Version), restartBtn);
            case UpdateStage.Available when rel != null:
                var dlBtn = WindowChrome.MakeMacButton(Loc.T("Update_Download"), () => _ = updates.DownloadAsync(rel));
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_AvailableDetail", rel.Version), dlBtn);
            case UpdateStage.Downloading when rel != null:
                var pct = (int)Math.Round(updates.Progress * 100);
                var track = new Border { Width = 120, Height = 6, CornerRadius = new CornerRadius(3), Background = new SolidColorBrush(Windows.UI.Color.FromArgb(40, 255, 255, 255)), VerticalAlignment = VerticalAlignment.Center };
                track.Child = new Border { Width = Math.Max(4, 120.0 * pct / 100.0), Height = 6, CornerRadius = new CornerRadius(3), HorizontalAlignment = HorizontalAlignment.Left, Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 10, 132, 255)) };
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_DownloadingDetail", rel.Version, pct), track);
            case UpdateStage.Verifying when rel != null:
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_VerifyingDetail", rel.Version), WindowChrome.MakeCaption("…", 13));
            case UpdateStage.Installing when rel != null:
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_RestartingDetail", rel.Version), WindowChrome.MakeCaption("…", 13));
            case UpdateStage.Failed:
                var retryBtn = WindowChrome.MakeMacButton(
                    rel != null ? Loc.T("Update_Retry") : Loc.T("Menu_CheckForUpdates"),
                    () => { if (rel != null) _ = updates.DownloadAsync(rel); else _ = updates.CheckAsync(); });
                return WindowChrome.MakeLabeledRow(updates.ErrorMessage ?? Loc.T("Update_InstallFailed"), retryBtn);
            default:
                var checkBtn = WindowChrome.MakeMacButton(
                    updates.IsChecking ? Loc.T("Update_Checking") : Loc.T("Menu_CheckForUpdates"),
                    () => _ = updates.CheckAsync());
                checkBtn.IsEnabled = !updates.IsChecking;
                return WindowChrome.MakeLabeledRow(Loc.Format("Update_CurrentVersion", UpdateCheck.Current), checkBtn);
        }
    }

    public static UIElement BuildShortcuts()
    {
        var prefs = AppPrefs.Shared;
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Shortcuts_Section")));

        var launcher = new ShortcutRecorder(Loc.T("Shortcuts_Launcher"), () => prefs.LauncherHotkey,
            v => { prefs.LauncherHotkey = v; prefs.Save(); }, () => ActiveHotkeys.LauncherDisplay);
        var stop = new ShortcutRecorder(Loc.T("Shortcuts_Stop"), () => prefs.StopHotkey,
            v => { prefs.StopHotkey = v; prefs.Save(); }, () => ActiveHotkeys.StopDisplay);
        string[] voiceCodes = ["LeftAlt", "LeftCtrl", "RightCtrl", "RightAlt", "Off"];
        string[] voiceLabels = [.. voiceCodes.Select(ActiveHotkeys.VoiceKeyLabel)];
        var hint = WindowChrome.MakeCaption(ShortcutsHintFor(prefs.VoiceKey), 11);
        var voiceHost = new ContentControl();
        void RebuildVoicePopup()
        {
            voiceHost.Content = WindowChrome.MakeMacPopup(voiceLabels, Math.Max(0, Array.IndexOf(voiceCodes, prefs.VoiceKey)), i =>
            {
                prefs.VoiceKey = voiceCodes[i];
                prefs.VoiceKeyUserChosen = true;
                prefs.Save();
            });
        }
        RebuildVoicePopup();
        Action syncPrefs = () => root.DispatcherQueue?.TryEnqueue(() =>
        {
            RebuildVoicePopup();
            hint.Text = ShortcutsHintFor(prefs.VoiceKey);
        });
        prefs.Changed += syncPrefs;
        root.Unloaded += (_, _) => prefs.Changed -= syncPrefs;

        var resetBtn = WindowChrome.MakeMacButton(Loc.T("Shortcuts_RestoreDefaults"), () =>
        {
            prefs.RestoreDefaultShortcuts();
        });

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WithNote(WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_Launcher"), launcher.Element), launcher.Note),
            WithNote(WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_Stop"), stop.Element), stop.Note),
            WindowChrome.MakeLabeledRow(Loc.T("Shortcuts_VoiceKey"), voiceHost),
            hint,
            resetBtn
        ], rowMinHeight: 40));
        return root;
    }

    static string ShortcutsHintFor(string code) => code == "Off"
        ? Loc.T("Shortcuts_HintOff")
        : Loc.Format("Shortcuts_HintFmt", ActiveHotkeys.VoiceKeyLabel(code));

    /// <summary>A row with its recorder note under it (collapsed until a key is refused), in one card row.</summary>
    static StackPanel WithNote(UIElement row, FrameworkElement note)
    {
        var stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(row);
        stack.Children.Add(note);
        return stack;
    }
}
