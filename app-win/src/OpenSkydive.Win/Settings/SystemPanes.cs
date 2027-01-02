using System.Diagnostics;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Design.Controls;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Builds the Connected Agents (with Antigravity decider), Service, and Permissions/Requirements panes
/// using macOS-style 37pt grouped rows and inset dividers.
/// </summary>
internal static class SystemPanes
{
    public static UIElement BuildAgents(ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Agents_DeciderSection")));
        var agyBin = ConnectedAgentsStore.FindAntigravityBinary();
        var decider = supervisor.Health?.Decider;
        var attachedAgy = decider?.Attached == true && (decider.Client?.Contains("antigravity", StringComparison.OrdinalIgnoreCase) ?? false);
        var agyBadge = attachedAgy
            ? WindowChrome.MakePillBadge(Loc.T("Agents_Attached"), WindowChrome.StatusGreen)
            : agyBin != null
                ? WindowChrome.MakePillBadge(Loc.T("Agents_Installed"), WindowChrome.Hex(0x5AAEFF))
                : WindowChrome.MakePillBadge(Loc.T("Agents_NotInstalled"), WindowChrome.StatusAmber);

        root.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(
                Loc.T("Agents_AntigravityTitle"), agyBadge,
                attachedAgy ? $"{decider?.Client}" : (agyBin ?? Loc.T("Agents_AntigravityHint")))
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Agents_AntigravityCmd")));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Agents_McpSection")));
        var listHost = new StackPanel { Spacing = 8 };
        void Reload()
        {
            listHost.Children.Clear();
            var agents = ConnectedAgentsStore.Load();
            if (agents.Count == 0)
            {
                listHost.Children.Add(WindowChrome.MakeCaption(Loc.T("Agents_Empty"), 12));
                return;
            }
            foreach (var a in agents)
            {
                var countText = a.Calls == 0
                    ? Loc.T("Agents_Connected")
                    : a.Unit == "runs" ? Loc.Format("Agents_Runs", a.Calls) : Loc.Format("Agents_Calls", a.Calls);
                if (a.Stopped > 0) countText += " " + Loc.Format("Agents_Stopped", a.Stopped);
                if (a.Failures > 0) countText += " " + Loc.Format("Agents_Failed", a.Failures);
                var badge = WindowChrome.MakePillBadge(countText, a.Failures > 0 ? WindowChrome.StatusAmber : WindowChrome.StatusGreen);
                listHost.Children.Add(WindowChrome.MakeLabeledRow(
                    a.Client, badge, $"{a.LastCall} · {ConnectedAgentsStore.DisplayTime(a.LastSeen)}"));
            }
        }
        Reload();
        var reloadBtn = new Button { Content = Loc.T("Common_Reload") };
        reloadBtn.Click += (_, _) => Reload();
        root.Children.Add(WindowChrome.MakeGroupedCard([listHost, reloadBtn]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.Format("Agents_EndpointHint", supervisor.Port)));
        return root;
    }

    public static UIElement BuildService(ServiceSupervisor supervisor)
    {
        var root = new StackPanel { Spacing = 4 };
        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("Pane_Service")));
        var h = supervisor.Health;

        var homeBox = new TextBox { Text = AppPrefs.Shared.ServiceHome, PlaceholderText = Loc.T("Service_HomePlaceholder"), Width = 240 };
        homeBox.TextChanged += (_, _) => { AppPrefs.Shared.ServiceHome = homeBox.Text.Trim(); AppPrefs.Shared.Save(); };

        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        var restartBtn = new Button { Content = Loc.T("Service_Restart"), IsEnabled = supervisor.CanRestart }; // also after the service exited (#157)
        restartBtn.Click += (_, _) => supervisor.RestartOwnedService();
        var logBtn = new Button { Content = Loc.T("Service_OpenLog") };
        logBtn.Click += (_, _) =>
        {
            var dir = AppPrefs.StateDir;
            Directory.CreateDirectory(dir);
            Process.Start(new ProcessStartInfo("explorer.exe", dir) { UseShellExecute = true });
        };
        actions.Children.Add(restartBtn);
        actions.Children.Add(logBtn);
        if (supervisor.IsDown)
        {
            // The Account page cannot reach a stopped service; logs still go, without it (AccountClient, OfflineLogs).
            var sendBtn = new Button { Content = Loc.T("Account_SendLogsEllipsis") };
            sendBtn.Click += (_, _) => _ = AccountDialogs.ShowLogs(sendBtn.XamlRoot);
            actions.Children.Add(sendBtn);
        }

        root.Children.Add(WindowChrome.MakeGroupedCard([
            MakeValueRow(Loc.T("Service_StatusLabel"), supervisor.StatusText),
            MakeValueRow(Loc.T("Service_EndpointLabel"), $"http://127.0.0.1:{supervisor.Port}/mcp"),
            MakeValueRow(Loc.T("Service_VersionLabel"), h?.Version ?? "—"),
            MakeValueRow(Loc.T("Service_ProviderLabel"), h?.Provider ?? "—"),
            MakeValueRow(Loc.T("Service_ModelLabel"), h?.Model ?? "—"),
            MakeValueRow(Loc.T("Service_McpToolsLabel"), h?.Models?.McpLabel ?? "—"),
            MakeValueRow(Loc.T("Service_StartedLabel"), ConnectedAgentsStore.DisplayTime(h?.Started)),
            WindowChrome.MakeLabeledRow(Loc.T("Service_HomeLabel"), homeBox),
            actions
        ]));
        root.Children.Add(WindowChrome.MakeGroupFooter(
            supervisor.CanRestart ? Loc.T("Service_OwnedNote") : Loc.T("Service_ExternalNote")));
        return root;
    }

    public static UIElement BuildRequirements(ServiceSupervisor supervisor, Action openOnboarding)
    {
        var root = new StackPanel { Spacing = 4 };
        var host = new StackPanel { Spacing = 4 };
        root.Children.Add(host);

        // The buttons are built once and stay in the tree: removing a focused Re-check button on each refresh
        // handed keyboard focus to the first focusable control, the sidebar search box (issue #85).
        var recheckBtn = new Button { Content = Loc.T("Requirements_Recheck") };
        var onbBtn = new Button { Content = Loc.T("Requirements_ReviewOnboarding") };
        onbBtn.Click += (_, _) => openOnboarding();
        var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        btnRow.Children.Add(recheckBtn);
        btnRow.Children.Add(onbBtn);
        root.Children.Add(WindowChrome.MakeGroupedCard([btnRow]));

        root.Children.Add(WindowChrome.MakeSectionLabel(Loc.T("HighRisk_SettingsSection")));
        var grantsHost = new StackPanel { Spacing = 8 };
        grantsHost.Children.Add(WindowChrome.MakeCaption(Loc.T("HighRisk_SettingsLoading"), 12));
        root.Children.Add(WindowChrome.MakeGroupedCard([grantsHost]));
        root.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("HighRisk_SettingsFooter")));

        var consentClient = new ConsentClient(() => supervisor.BaseUri);
        var uiDispatcher = root.DispatcherQueue;
        var disposed = false;
        async Task RefreshGrantsAsync(bool retry = false)
        {
            List<HighRiskGrant>? grants = null;
            for (var attempt = 0; attempt < (retry ? 12 : 1) && !disposed; attempt++)
            {
                grants = await consentClient.ListGrantsAsync();
                if (grants is not null) break;
                if (retry) await Task.Delay(1200);
            }
            if (disposed) return;
            grantsHost.Children.Clear();
            if (grants is null)
            {
                grantsHost.Children.Add(WindowChrome.MakeCaption(Loc.T("HighRisk_SettingsLoading"), 12));
                return;
            }
            if (grants.Count == 0)
            {
                grantsHost.Children.Add(WindowChrome.MakeCaption(Loc.T("HighRisk_SettingsEmpty"), 12));
                return;
            }
            foreach (var g in grants)
            {
                var revokeBtn = new Button { Content = Loc.T("HighRisk_Revoke") };
                Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(revokeBtn, $"RevokeHighRisk:{g.Id}");
                var appId = g.Id;
                revokeBtn.Click += async (_, _) =>
                {
                    await consentClient.RevokeGrantAsync(appId);
                    await RefreshGrantsAsync(retry: false);
                };
                grantsHost.Children.Add(WindowChrome.MakeLabeledRow(g.Name, revokeBtn, g.Id));
            }
        }
        Action onGrantsChanged = () => (uiDispatcher ?? root.DispatcherQueue)?.TryEnqueue(() => _ = RefreshGrantsAsync(retry: false));
        HighRiskConsentCenter.GrantsChanged += onGrantsChanged;
        supervisor.StateChanged += onGrantsChanged;
        root.Unloaded += (_, _) =>
        {
            disposed = true;
            HighRiskConsentCenter.GrantsChanged -= onGrantsChanged;
            supervisor.StateChanged -= onGrantsChanged;
        };
        _ = RefreshGrantsAsync(retry: true);

        var checking = false;
        async Task RefreshAsync()
        {
            if (checking) return;
            checking = true;
            try
            {
                host.Children.Clear();
                host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Requirements_Checking")));
                var r = await RequirementsChecker.CheckAsync();
                host.Children.Clear();
                AddResults(host, r);
            }
            finally { checking = false; }
        }
        recheckBtn.Click += (_, _) => _ = RefreshAsync();

        _ = RefreshAsync();
        return root;
    }

    private static void AddResults(StackPanel host, RequirementsReport r)
    {
        var micDetail = r.MicScripted
            ? Loc.T("Req_MicReady")
            : !r.MicPrivacyAllowed
                ? Loc.T("Req_MicPrivacyOff")
                : !r.MicDeviceFound
                    ? Loc.T("Req_MicNoDevice")
                    : Loc.T("Req_MicReady");
        var integrityDetail = string.Equals(r.IntegrityLevel, "medium", StringComparison.OrdinalIgnoreCase)
            ? Loc.T("Req_IntegrityOk")
            : string.Equals(r.IntegrityLevel, "high", StringComparison.OrdinalIgnoreCase)
                ? Loc.T("Req_IntegrityElevated")
                : Loc.Format("Req_IntegrityWarn", r.IntegrityLevel);
        host.Children.Add(WindowChrome.MakeGroupedCard([
            MakeCheckRow(Loc.T("Req_Microphone"), r.MicReady, micDetail),
            MakeCheckRow(Loc.T("Req_Helper"), r.HelperFound,
                r.HelperFound ? (r.HelperAnswers ? $"{Loc.T("Req_HelperAnswering")} ({r.HelperVersion})" : r.HelperPath) : Loc.T("Req_HelperMissing")),
            MakeCheckRow(Loc.T("Req_Session"), r.InteractiveSession,
                r.InteractiveSession ? Loc.Format("Req_SessionOk", r.SessionId) : Loc.T("Req_SessionFail")),
            MakeCheckRow(Loc.T("Req_Integrity"), r.NormalIntegrity, integrityDetail)
        ]));
        host.Children.Add(WindowChrome.MakeGroupFooter(Loc.T("Requirements_NoTccNote")));
    }

    private static Grid MakeValueRow(string label, string value) =>
        WindowChrome.MakeLabeledRow(label, new TextBlock
        {
            Text = value,
            FontSize = 13,
            TextAlignment = TextAlignment.Right,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 280
        });

    private static Grid MakeCheckRow(string title, bool ok, string detail) =>
        WindowChrome.MakeLabeledRow(
            title,
            WindowChrome.MakePillBadge(ok ? Loc.T("Status_Ready") : Loc.T("Status_Check"), ok ? WindowChrome.StatusGreen : WindowChrome.StatusAmber),
            detail);
}
