using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings &gt; Model, as the macOS ModelSettings.swift: the providers in config.json, a pasted API key per provider
/// (Credential Manager, <see cref="ModelKeys"/>; the key environment variable stays as the advanced option), and the
/// agent settings. Adding or removing a provider redraws the pane so "Active provider" names the one being edited.
/// </summary>
internal static class ModelPane
{
    /// <summary>The user picked or added a provider since the last save: Save then makes that pick take effect (#45).</summary>
    static bool picked;

    public static UIElement Build(ConfigStore config, ServiceSupervisor supervisor)
    {
        var host = new ContentControl { HorizontalContentAlignment = HorizontalAlignment.Stretch };
        void Fill(string? note = null) => host.Content = Content(config, supervisor, Fill, note);
        Fill();
        return host;
    }

    static UIElement Content(ConfigStore config, ServiceSupervisor supervisor, Action<string?> redraw, string? note)
    {
        var root = new StackPanel { Spacing = 4 };
        // Relays and custom APIs first (RelayPane): a switch there reloads config.json and redraws this pane.
        root.Children.Add(RelayPane.Build(config, supervisor, () => redraw(null)));
        root.Children.Add(RelayParts.GeekSectionLabel(Loc.T("Model_ProviderSection")));

        var active = config.GetActive();
        var providerNames = config.Providers.Select(p => p.Name).ToArray();
        var nameBox = WindowChrome.MakeMacTextField(active?.Name ?? "", "", 220);
        var urlBox = WindowChrome.MakeMacTextField(active?.BaseUrl ?? "", "", 250);
        var modelBox = WindowChrome.MakeMacTextField(active?.Model ?? "", "", 220);
        var convIdx = Math.Max(0, Array.IndexOf(ConfigStore.Conventions, active?.Convention ?? "norm1000"));
        var convPopup = WindowChrome.MakeMacPopup(ConfigStore.Conventions, convIdx, i => convIdx = i);
        var streamVal = active?.Stream ?? true;
        var streamSwitch = WindowChrome.MakeMacSwitch(streamVal, on => streamVal = on);
        var envBox = WindowChrome.MakeMacTextField(active?.ApiKeyEnv ?? "", Loc.T("Model_ApiKeyPlaceholder"), 220);
        var keyRow = KeyRow(active?.Name ?? "", out var keyBox, () => redraw(Loc.T("Model_KeyRemoved")));

        // Edits so far go into the provider being shown (not yet to disk), so a redraw keeps them.
        void CommitProvider()
        {
            if (config.GetActive() is not { } cur) return;
            var oldName = cur.Name;
            cur.Name = nameBox.Text.Trim();
            cur.BaseUrl = urlBox.Text.Trim();
            cur.Model = modelBox.Text.Trim();
            cur.Convention = ConfigStore.Conventions[Math.Max(0, convIdx)];
            cur.Stream = streamVal;
            cur.ApiKeyEnv = envBox.Text.Trim();
            if (cur.Name.Length > 0) ModelKeys.Rename(oldName, cur.Name);
            if (keyBox.Password.Trim().Length > 0) ModelKeys.Save(cur.Name.Length > 0 ? cur.Name : oldName, keyBox.Password);
            config.ActiveProvider = cur.Name;
        }

        var providerPopup = WindowChrome.MakeMacPopup(providerNames, Math.Max(0, Array.IndexOf(providerNames, config.ActiveProvider)), i =>
        {
            if (i < 0 || i >= config.Providers.Count) return;
            CommitProvider();
            config.ActiveProvider = config.Providers[i].Name;
            picked = true;
            redraw(null);
        });
        var providerBtns = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        providerBtns.Children.Add(WindowChrome.MakeMacButton(Loc.T("Model_AddProvider"), () => { CommitProvider(); config.AddProvider(); picked = true; redraw(null); }));
        providerBtns.Children.Add(WindowChrome.MakeMacButton(Loc.T("Model_RemoveProvider"), () =>
        {
            if (config.GetActive() is { } cur) ModelKeys.Forget(cur.Name);
            config.RemoveActive();
            redraw(null);
        }, config.Providers.Count > 1));

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Model_ActiveProvider"), providerPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Name"), nameBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_BaseUrl"), urlBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_ModelName"), modelBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Coordinates"), convPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Stream"), streamSwitch),
            WindowChrome.MakeLabeledRow(Loc.T("Model_ApiKey"), keyRow),
            WindowChrome.MakeLabeledRow(Loc.T("Model_ApiKeyEnv"), envBox),
            providerBtns
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Model_ApiKeyNote")));
        var commitLive = LiveVideoPane.Add(root, config);

        var agentHeader = WindowChrome.MakeSectionLabel(Loc.T("Model_AgentSection"));
        agentHeader.Margin = new Thickness(14, 19, 0, 4);
        root.Children.Add(agentHeader);
        var deciderIdx = Math.Max(0, Array.IndexOf(ConfigStore.Deciders, config.Decider));
        var deciderPopup = WindowChrome.MakeMacPopup([Loc.T("Agent_Auto"), Loc.T("Agent_McpOnly"), Loc.T("Agent_BuiltIn")], deciderIdx, i => deciderIdx = i);
        var agyModelBox = WindowChrome.MakeMacTextField(config.AntigravityModel, Loc.T("Model_AgyDefault"), 220);
        var speedIdx = Math.Max(0, Array.IndexOf(ConfigStore.Speeds, config.Speed));
        var speedPopup = WindowChrome.MakeMacPopup([Loc.T("Model_SpeedFast"), Loc.T("Model_SpeedBalanced"), Loc.T("Model_SpeedThorough")], speedIdx, i => speedIdx = i);

        var instrStack = new StackPanel { Spacing = 6 };
        instrStack.Children.Add(new TextBlock { Text = Loc.T("Model_Instructions"), FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        var instrBox = new TextBox { Text = config.Instructions, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, Height = 68, UseSystemFocusVisuals = false };
        instrStack.Children.Add(instrBox);

        var statusNote = WindowChrome.MakeGroupFooter(note ?? Loc.Format("Model_ConfigPath", config.ConfigPath));
        void CommitAll()
        {
            CommitProvider();
            // The planner prefers agent.provider (src/agent/runs.js plannerName): a model picked earlier in the
            // Agent menu would otherwise keep running after the user set up another one here.
            if (config.AgentProvider.Length > 0 && config.GetActive() is { } cur) config.AgentProvider = cur.Name;
            config.Decider = ConfigStore.Deciders[Math.Max(0, deciderIdx)];
            config.AntigravityModel = agyModelBox.Text.Trim();
            config.Speed = ConfigStore.Speeds[Math.Max(0, speedIdx)];
            config.Instructions = instrBox.Text;
            commitLive();
        }
        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        btnRow.Children.Add(WindowChrome.MakeMacButton(Loc.T("Common_Save"), async () =>
        {
            var newKey = keyBox.Password.Trim().Length > 0;
            CommitAll();
            if (!config.Save()) { statusNote.Text = config.Error ?? Loc.T("Common_Error"); return; }
            var hostedOff = await HostedOffForPick();
            redraw(hostedOff ? Loc.T("Model_HostedOff")
                : newKey ? Loc.T(supervisor.OwnsService ? "Model_KeySavedRestart" : "Model_KeySavedExternal") : Loc.T("Common_Saved"));
        }));
        btnRow.Children.Add(WindowChrome.MakeMacButton(Loc.T("Model_SaveRestart"), async () =>
        {
            CommitAll();
            if (!config.Save()) { statusNote.Text = config.Error ?? Loc.T("Common_Error"); return; }
            var hostedOff = await HostedOffForPick();
            supervisor.RestartOwnedService();
            redraw(Loc.T(hostedOff ? "Model_HostedOff" : "Common_Saved"));
        }, supervisor.OwnsService));

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Model_Decider"), deciderPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Model_AgyModel"), agyModelBox),
            WindowChrome.MakeLabeledRow(Loc.T("Model_Speed"), speedPopup),
            instrStack,
            btnRow
        ]));
        root.Children.Add(statusNote);
        return root;
    }

    /// <summary>
    /// The hosted model plans over any saved pick while "Use the hosted model for the agent" is on (docs/account.md), so a
    /// provider the user picked would silently not run. Saving that pick turns the switch off (Settings &gt; Account turns it
    /// back on), as the macOS model cards' Use does (ModelCards.swift). True when it was turned off.
    /// </summary>
    static async Task<bool> HostedOffForPick()
    {
        if (!picked) return false;
        picked = false;
        try
        {
            var s = await AccountClient.Status();
            if (!s.SignedIn || s.HostedModel is null || !s.UseHosted) return false;
            return !(await AccountClient.UseHosted(false)).UseHosted;
        }
        catch { return false; }
    }

    /// <summary>A password box for a new key; with one saved it says so (the key is never shown) and offers Remove.</summary>
    internal static FrameworkElement KeyRow(string provider, out PasswordBox box, Action removed)
    {
        var saved = ModelKeys.Has(provider);
        box = OpenSkydive.Design.Controls.MacField.Apply(new PasswordBox
        {
            Width = 180, FontSize = 13, MinHeight = 22, UseSystemFocusVisuals = false, HorizontalContentAlignment = HorizontalAlignment.Right,
            PlaceholderText = Loc.T(saved ? "Model_ApiKeySaved" : "Model_ApiKeyPaste")
        }, WindowChrome.TextPrimary);
        var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        row.Children.Add(box);
        if (saved) row.Children.Add(WindowChrome.MakeMacButton(Loc.T("Model_RemoveProvider"), () => { ModelKeys.Forget(provider); removed(); }));
        return row;
    }
}
