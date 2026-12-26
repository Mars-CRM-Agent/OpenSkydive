using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;
using Windows.UI;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Model, above Provider: "Relays and custom APIs", one card per provider a user added (a relay / 中转站,
/// OpenAI or Anthropic format) with what it serves now, its format, key and fallback, Test, Edit, Use and Remove, as the
/// macOS RelayCards.swift (docs/windows-parity/settings-panes.md 5.5). Everything goes through the service
/// (<see cref="RelayClient"/>), the same code agents call over MCP. The list is read every 3 s while the page is open, so a
/// relay an agent adds appears; when it changes, config.json is read again so Provider below shows the same state.
/// </summary>
internal static class RelayPane
{
    /// <summary>Presets and the built-in default have their own rows; the same names as macOS RelayCardsSection.presetNames.</summary>
    static readonly HashSet<string> Presets = ["local-qwen4", "ollama", "openrouter"];
    /// <summary>The list last shown, across redraws, so a change (not the first read) reloads config.json once.</summary>
    static string? lastSeen;
    static readonly Dictionary<string, RelayTest> Tests = [];

    public static UIElement Build(ConfigStore config, ServiceSupervisor supervisor, Action reload)
    {
        var root = new StackPanel { Spacing = 8, Margin = new Thickness(0, 0, 0, 14) };
        root.Children.Add(RelayParts.GeekSectionLabel(Loc.T("Relay_Title")));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Relay_Intro")));
        var state = WindowChrome.MakeGroupFooter("");
        var failure = WindowChrome.MakeCaption("", 11);
        failure.Foreground = new SolidColorBrush(WindowChrome.StatusRed);
        var cards = new StackPanel { Spacing = 8 };
        var note = WindowChrome.MakeCaption("", 11);
        note.Foreground = new SolidColorBrush(WindowChrome.StatusAmber);
        var agentBox = AgentPrompt(supervisor.Port);
        agentBox.Visibility = Visibility.Collapsed;
        RelayList? list = null;
        List<string> Names() => (list?.Providers ?? []).Select(p => p.Name).ToList();

        async Task Refresh(bool fromPoll)
        {
            var fresh = await RelayClient.List(supervisor.BaseUri);
            var seen = fresh?.Providers is { } ps ? string.Join(";", ps.Select(p => p.Signature)) : null;
            if (lastSeen is not null && seen is not null && seen != lastSeen)
            {
                // The service changed config.json (here or by an agent): show the same state below.
                lastSeen = seen;
                config.Load();
                reload();
                return;
            }
            lastSeen = seen ?? lastSeen;
            if (fromPoll && fresh is not null && list is not null && seen == string.Join(";", (list.Providers ?? []).Select(p => p.Signature))) return;
            list = fresh;
            Render();
        }

        void Render()
        {
            var relays = (list?.Providers ?? []).Where(p => !Presets.Contains(p.Name)).ToList();
            state.Text = list is null ? Loc.T("Relay_NoService") : relays.Count == 0 ? Loc.T("Relay_Empty") : "";
            state.Visibility = state.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            note.Text = list?.PlannerNote ?? "";
            note.Visibility = note.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            cards.Children.Clear();
            foreach (var p in relays) cards.Children.Add(Card(p));
        }

        async Task Edit(RelayProvider? p, bool preset = false)
        {
            if (root.XamlRoot is null) return;
            try { if (await RelayDialog.Show(root.XamlRoot, supervisor.BaseUri, p, Names(), preset)) await Refresh(false); }
            catch (Exception e) { CrashLog.Write("relay dialog", e); failure.Text = e.Message; }
        }

        RelayProvider OpenAIPreset()
        {
            var existing = Names();
            var name = "openai";
            for (var n = 2; existing.Contains(name); n++) name = $"openai-{n}";
            return new RelayProvider { Name = name, BaseUrl = "", Model = "gpt-6.2-sol", Convention = "pixels", Format = "openai", Key = "none" };
        }

        UIElement Card(RelayProvider p)
        {
            var chips = new List<Border>();
            var vision = p.InUse.Contains("vision");
            var planner = p.InUse.Contains("planner");
            if (vision || planner) chips.Add(Pill(Loc.T(vision && planner ? "Relay_InUse" : vision ? "Relay_InUseClicks" : "Relay_InUsePlanning"), VoiceParts.Accent));
            chips.Add(VoiceParts.Chip("\uE753", Loc.T(p.Format == "anthropic" ? "Relay_FormatAnthropic" : "Relay_FormatOpenAI")));
            if (p.Fallbacks is [var fb, ..]) chips.Add(VoiceParts.Chip("\uE72C", Loc.Format("Relay_FallsBack", fb)));
            chips.Add(p.Key == "none" ? Pill(Loc.T("Relay_NoKey"), WindowChrome.StatusAmber) : VoiceParts.Chip("\uE8D7", Loc.T("Relay_KeySaved")));
            if (Tests.TryGetValue(p.Name, out var t))
                chips.Add(t.Ok == true ? Pill(Loc.Format("Relay_Connected", t.Ms ?? 0), WindowChrome.StatusGreen)
                    : Pill(t.Status is { } s ? Loc.Format("Relay_Http", s) : Loc.T("Relay_Unreachable"), WindowChrome.StatusRed));

            var buttons = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Bottom };
            buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_Test"), async () =>
            {
                Tests[p.Name] = await RelayClient.Test(supervisor.BaseUri, new() { ["name"] = p.Name }) ?? new RelayTest { Ok = false, Error = Loc.T("Relay_NoAnswer") };
                Render();
            }));
            buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_Edit"), async () => await Edit(p)));
            if (!(vision && planner))
                buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_Use"), async () =>
                {
                    var r = await RelayClient.Use(supervisor.BaseUri, p.Name);
                    failure.Text = r?.Error ?? (r is null ? Loc.T("Relay_NoAnswer") : "");
                    await Refresh(false);
                }));
            buttons.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_Remove"), async () =>
            {
                var r = await RelayClient.Remove(supervisor.BaseUri, p.Name);
                failure.Text = r?.Error ?? (r is null ? Loc.T("Relay_NoAnswer") : "");
                if (r?.Error is null) ModelKeys.Delete(p.Name);
                Tests.Remove(p.Name);
                await Refresh(false);
            }));
            foreach (var b in buttons.Children.OfType<Button>())
                if (b.Content is string s) Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, $"{s} {p.Name}");
                else if (b.Content is TextBlock tb) Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(b, $"{tb.Text} {p.Name}");
            return RelayParts.Card(p.Name, p.Brand, string.Join(" · ", new[] { p.Host, p.Model }.Where(s => !string.IsNullOrEmpty(s))),
                chips, buttons, vision || planner, Tests.TryGetValue(p.Name, out var tt) && tt.Ok != true ? RelayParts.TestNote(tt, p.Model ?? "") : null);
        }

        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        row.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_Add"), async () => await Edit(null)));
        var openaiBtn = WindowChrome.MakeMacButton(Loc.T("Relay_ConnectOpenAI"), async () => await Edit(OpenAIPreset(), preset: true));
        var brandPath = System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "Brands", "openai.png");
        if (System.IO.File.Exists(brandPath))
        {
            var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6, VerticalAlignment = VerticalAlignment.Center };
            content.Children.Add(new Border
            {
                Width = 15, Height = 15, CornerRadius = new CornerRadius(3.5), Padding = new Thickness(1),
                Background = new SolidColorBrush(Colors.White), VerticalAlignment = VerticalAlignment.Center,
                Child = new Image { Source = new Microsoft.UI.Xaml.Media.Imaging.BitmapImage(new Uri(brandPath)), Stretch = Stretch.Uniform },
            });
            content.Children.Add(new TextBlock { Text = Loc.T("Relay_ConnectOpenAI"), FontSize = 12, Foreground = new SolidColorBrush(WindowChrome.TextPrimary), VerticalAlignment = VerticalAlignment.Center });
            openaiBtn.Content = content;
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(openaiBtn, Loc.T("Relay_ConnectOpenAI"));
        }
        row.Children.Add(openaiBtn);
        row.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_AgentSetup"), () =>
            agentBox.Visibility = agentBox.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible));
        row.Children.Add(failure);
        root.Children.Add(state);
        root.Children.Add(row);
        root.Children.Add(agentBox);
        root.Children.Add(cards);
        root.Children.Add(note);

        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        timer.Tick += async (_, _) => await Refresh(true);
        root.Loaded += async (_, _) => { timer.Start(); await Refresh(false); if (Environment.GetEnvironmentVariable("OPENSKYDIVE_SETTINGS_SHEET") == "relay") await Edit(null); };
        root.Unloaded += (_, _) => timer.Stop();
        Render();
        return root;
    }

    static Border Pill(string text, Color tint) => WindowChrome.MakePillBadge(text, tint);

    static UIElement AgentPrompt(int port)
    {
        var prompt = RelayClient.AgentPrompt(port);
        var box = new StackPanel { Spacing = 6 };
        box.Children.Add(WindowChrome.MakeCaption(Loc.T("Relay_AgentIntro"), 12));
        box.Children.Add(new TextBox { Text = prompt, IsReadOnly = true, TextWrapping = TextWrapping.Wrap, MaxHeight = 110, FontSize = 12 });
        Button? copy = null;
        copy = WindowChrome.MakeMacButton(Loc.T("Relay_CopyPrompt"), () =>
        {
            var data = new Windows.ApplicationModel.DataTransfer.DataPackage();
            data.SetText(prompt);
            Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data);
            if (copy?.Content is TextBlock tb) tb.Text = Loc.T("Relay_Copied"); else if (copy is not null) copy.Content = Loc.T("Relay_Copied");
        });
        box.Children.Add(copy);
        return box;
    }
}
