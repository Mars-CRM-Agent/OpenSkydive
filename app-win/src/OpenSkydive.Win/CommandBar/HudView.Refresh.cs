using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Shapes;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.CommandBar;

/// <summary>State-to-UI refresh helpers for <see cref="HudView"/>.</summary>
public sealed partial class HudView
{
    /// <summary>What the capsules and task rows were last built from: Refresh runs on every partial voice result and
    /// health poll, and rebuilding unchanged glass drops it from the blurred backdrop for a frame (black band, #36).</summary>
    string? capsulesKey, tasksKey;

    public void Refresh()
    {
        if (model.IsListening && typingStack.Visibility == Visibility.Visible && inputBox.FocusState != FocusState.Unfocused) actionBtn.Focus(FocusState.Pointer); // keep Esc
        typingStack.Visibility = model.IsListening ? Visibility.Collapsed : Visibility.Visible;
        listeningRow.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        levelMeter.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        levelMeter.SetAnimating(model.IsListening);
        voiceGlow.Visibility = model.IsListening ? Visibility.Visible : Visibility.Collapsed;
        if (model.IsListening)
        {
            levelMeter.UpdateLevels(model.Levels);
            voiceGlow.UpdateLevel(model.Levels[^1]);
        }

        var stops = model.IsBusy || model.Consent is not null;
        micGlyph.Visibility = stops ? Visibility.Collapsed : Visibility.Visible;
        stopGlyph.Visibility = stops ? Visibility.Visible : Visibility.Collapsed;

        if (!model.IsListening)
        {
            if (inputBox.Text != model.Text) { updatingText = true; inputBox.Text = model.Text; updatingText = false; }
            var caption = model.Mode switch
            {
                HudMode.Steer => Loc.T("Bar_CaptionSteer"),
                HudMode.ContinueLast => Loc.T("Bar_CaptionContinue"),
                _ => model.StartFresh ? Loc.T(model.Phase == HudPhase.Running ? "Bar_CaptionNewReplaces" : "Bar_CaptionNew") : null,
            };
            captionBlock.Text = caption ?? "";
            captionBlock.Visibility = caption is null ? Visibility.Collapsed : Visibility.Visible;
            inputBox.PlaceholderText = model.Mode switch
            {
                HudMode.Steer => Loc.T("Bar_PlaceholderSteer"),
                HudMode.ContinueLast => Loc.T("Bar_PlaceholderContinue"),
                _ => Loc.T("Bar_Placeholder"),
            };
        }
        else
        {
            var hasTake = !string.IsNullOrEmpty(model.Text);
            listenText.Text = hasTake ? model.Text : model.ListeningStatus;
            listenText.HorizontalAlignment = hasTake ? HorizontalAlignment.Center : HorizontalAlignment.Right;
            listenText.FontSize = hasTake ? 16 : 15;
            listenText.Foreground = new SolidColorBrush(hasTake ? Colors.White : BarInk.Secondary);
        }

        statusIdleRow.Visibility = Visibility.Visible;
        RefreshIdleCapsules();
        RefreshConsent();
        if (agentMenuOpen) agentMenuCard.Update(model.Health?.Decider);
        agentMorph.SetOpen(agentMenuOpen, voiceMorph);
        agentMorph.Sync();
        RefreshVoiceMenu();
        RefreshTasks();
    }

    public void SetAgentMenuOpen(bool open)
    {
        if (agentMenuOpen == open) return;
        if (open) voiceMenuOpen = false;
        agentMenuOpen = open;
        Refresh();
    }

    void RefreshIdleCapsules()
    {
        var key = string.Join("\u001f", LocalVoiceModels.ModelId(AppPrefs.Shared.SpeechEngine) is not null,
            VoiceMenuCard.Title(), model.Health?.Ok, model.Health?.Model, model.Health?.Provider,
            model.Health?.Models is { } km ? km.AgentGlyph + km.AgentLabel : null, Loc.T("Bar_Ready"));
        if (key == capsulesKey) return;
        capsulesKey = key;
        idleCapsules.Children.Clear();
        idleCapsules.ColumnDefinitions.Clear();
        idleCapsules.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        idleCapsules.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        // The Voice capsule shows even while the service is down; MCP tools moved to Settings > Service.
        idleCapsules.Children.Add(MakeVoicePill());
        UIElement second;
        if (model.Health?.Models is { } m)
        {
            // The Agent capsule stretches to the speaker (as macOS HUDView.status): left and right outer gaps are both 8 DIP.
            var agentBtn = ControlPalette.CreateBareButton();
            agentBtn.HorizontalAlignment = HorizontalAlignment.Stretch;
            agentBtn.Content = MakeAgentPill(m.AgentGlyph, Loc.Format("Bar_AgentPill", AgentTitle(m.AgentLabel)), agentMorph);
            agentBtn.Click += (_, _) => SetAgentMenuOpen(!agentMenuOpen);
            agentPill = agentBtn;
            second = agentBtn;
        }
        else
        {
            var text = model.Health is { Ok: true } h
                ? Loc.Format("Bar_Ready", h.Model ?? Loc.T("Bar_Model"), h.Provider ?? "provider")
                : Loc.T("Bar_Offline");
            var pill = MakePill(model.Health is { Ok: true } ? "\uE950" : "\uE7BA", text, maxWidth: double.PositiveInfinity);
            pill.HorizontalAlignment = HorizontalAlignment.Left;
            second = pill;
        }
        Grid.SetColumn((FrameworkElement)second, 1);
        idleCapsules.Children.Add(second);
    }

    /// <summary>"antigravity/1.6.0 · mcp" -> "antigravity · mcp", as macOS HUDView.agentTitle: the client version only crowds the row.</summary>
    internal static string AgentTitle(string label)
    {
        var s = System.Text.RegularExpressions.Regex.Replace(label, "/[0-9][0-9.]*", "");
        const int limit = 26;
        if (s.Length <= limit) return s;
        var head = (limit - 1) / 2;
        return s[..head] + "…" + s[^(limit - 1 - head)..];
    }

    static Grid MakeAgentPill(string glyph, string text, DropdownMorph menu) =>
        MakeMenuPill(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }, text, menu, double.PositiveInfinity, double.PositiveInfinity, fills: true);

    /// <summary>`fills`: the capsule takes the row's remaining width, text left-aligned and the chevron at its right end; given less room, the text trims with an ellipsis.</summary>
    static Grid MakeMenuPill(UIElement icon, string text, DropdownMorph menu, double maxWidth, double textMax, bool fills = false)
    {
        var host = new Grid
        {
            Height = 40,
            MaxWidth = maxWidth,
            HorizontalAlignment = fills ? HorizontalAlignment.Stretch : HorizontalAlignment.Left,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(host, 20);
        var row = new Grid { ColumnSpacing = 8, Padding = new Thickness(16, 0, fills ? 16 : 14, 0), VerticalAlignment = VerticalAlignment.Center };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        // Star, not Auto: an Auto column measures its text without a limit, so the text was cut off instead of trimmed.
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var label = new TextBlock
        {
            Text = text,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            MaxWidth = textMax,
            HorizontalAlignment = HorizontalAlignment.Left,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var chevron = new FontIcon
        {
            Glyph = "\uE70D",
            RenderTransformOrigin = new Windows.Foundation.Point(0.5, 0.5),
            RenderTransform = menu.NewArrow(),
            FontSize = 12,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(label, 1);
        Grid.SetColumn(chevron, 2);
        row.Children.Add(icon);
        row.Children.Add(label);
        row.Children.Add(chevron);
        host.Children.Add(row);
        return host;
    }

    void RefreshTasks()
    {
        var items = board.Items;
        var now = DateTime.UtcNow;
        var show = Math.Min(items.Count, TaskBoard.MaxRows);
        var key = string.Join("\u001f", items.Take(show).Select(i => $"{i.Agent}|{i.Line}|{TaskElapsed(i, now)}"))
            + "\u001f" + items.Count + Loc.T("Bar_Done");
        if (key == tasksKey) return;
        tasksKey = key;
        taskRows.Children.Clear();
        taskRows.Visibility = items.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        for (var i = 0; i < show; i++)
            taskRows.Children.Add(MakeTaskRow(items[i], now));
        if (items.Count > TaskBoard.MaxRows)
            taskRows.Children.Add(MakePill("\uE712", Loc.Format("Bar_MoreRunning", items.Count - TaskBoard.MaxRows), maxWidth: 560));
    }

    static Grid MakeTaskRow(TaskBoard.Item item, DateTime now)
    {
        var active = item.IsActive(now);
        var elapsed = TaskElapsed(item, now);

        var host = new Grid
        {
            Width = 560,
            Height = 40,
            CornerRadius = new CornerRadius(20),
            Padding = new Thickness(16, 0, 16, 0),
            ColumnSpacing = 8,
        };
        HudGlass.Dress(host, 20);
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        var icon = active ? OutputCard.CreateSparkleGlyph() : item.Failed ? FailedGlyph.Create(Colors.White) : OutputCard.CreateCheckCircleGlyph();
        var agent = new TextBlock
        {
            Text = item.Agent,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            VerticalAlignment = VerticalAlignment.Center,
        };
        var line = new TextBlock
        {
            Text = item.Line,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Color.FromArgb(220, 255, 255, 255)),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        var time = new TextBlock
        {
            Text = elapsed,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 14,
            FontWeight = Microsoft.UI.Text.FontWeights.Medium,
            Foreground = new SolidColorBrush(BarInk.Secondary),
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(icon, 0);
        Grid.SetColumn(agent, 1);
        Grid.SetColumn(line, 2);
        Grid.SetColumn(time, 3);
        host.Children.Add(icon);
        host.Children.Add(agent);
        host.Children.Add(line);
        host.Children.Add(time);
        return host;
    }

    static string TaskElapsed(TaskBoard.Item item, DateTime now)
    {
        var secs = Math.Max(1, (int)(now - item.Updated).TotalSeconds);
        return item.IsActive(now) ? (secs >= 60 ? $"{secs / 60}m {secs % 60}s" : $"{secs}s") : Loc.T(item.Failed ? "Bar_Failed" : "Bar_Done");
    }

    static Grid MakePill(string glyph, string text, double maxWidth = 280) =>
        MakePill(new FontIcon { Glyph = glyph, FontSize = 16, Foreground = new SolidColorBrush(Colors.White) }, text, maxWidth);

    static Grid MakePill(UIElement icon, string text, double maxWidth = 280)
    {
        var host = new Grid
        {
            Height = 40,
            MaxWidth = maxWidth,
            HorizontalAlignment = HorizontalAlignment.Left,
            CornerRadius = new CornerRadius(20),
        };
        HudGlass.Dress(host, 20);
        // A Grid, not a horizontal StackPanel: a StackPanel gives its text unlimited width, so a capsule capped by
        // MaxWidth cut the text and its right padding off ("服务未连接 · 任务会先", v0.1.36) instead of trimming it.
        var row = new Grid { ColumnSpacing = 8, Padding = new Thickness(16, 0, 16, 0), VerticalAlignment = VerticalAlignment.Center };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.Children.Add(icon);
        var label = new TextBlock
        {
            Text = text,
            FontFamily = new FontFamily("Segoe UI Variable Text"),
            FontSize = 16,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Colors.White),
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxLines = 1,
            VerticalAlignment = VerticalAlignment.Center,
        };
        Grid.SetColumn(label, 1);
        row.Children.Add(label);
        host.Children.Add(row);
        return host;
    }

    static UIElement CreateWaveformGlyph()
    {
        var stack = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 2,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            IsHitTestVisible = false,
        };
        var white = new SolidColorBrush(Colors.White);
        foreach (var h in new[] { 5.0, 10.0, 15.0, 10.0, 5.0 })
            stack.Children.Add(new Border { Width = 2, Height = h, CornerRadius = new CornerRadius(1), Background = white, VerticalAlignment = VerticalAlignment.Center });
        return stack;
    }
}
