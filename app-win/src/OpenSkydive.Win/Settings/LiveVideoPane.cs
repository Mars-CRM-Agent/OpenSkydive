using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>The Live video section of Settings &gt; Model, as the macOS LiveVideoSection (LiveVideo.swift). Signed in
/// with a plan that includes Mars-Live, the Service picker offers "Mars-Live 1.0 · Cloud" first; picked, it needs no
/// key and has no model to pick, so those rows go and the hint and footer drop the own-key wording.</summary>
internal static class LiveVideoPane
{
    /// <summary>Scrolls the Settings page to <paramref name="header"/> once. A new window builds its page before it has
    /// a size, when bringing an element into view does nothing, so this waits for a viewport.</summary>
    static void ScrollToWhenLaidOut(FrameworkElement header)
    {
        void Try(object? sender, object e)
        {
            DependencyObject? up = header;
            while (up != null && up is not ScrollViewer) up = VisualTreeHelper.GetParent(up);
            if (up is not ScrollViewer sv || sv.Content is not UIElement content || sv.ViewportHeight <= 0 || header.ActualHeight <= 0) return;
            header.LayoutUpdated -= Try;
            var y = header.TransformToVisual(content).TransformPoint(new Windows.Foundation.Point(0, 0)).Y;
            sv.ChangeView(null, Math.Max(0, y - 8), null, true);
        }
        header.LayoutUpdated += Try;
    }

    /// <summary>Adds the section to <paramref name="root"/>; the returned action commits its edits into the config.</summary>
    public static Action Add(StackPanel root, ConfigStore config)
    {
        var header = WindowChrome.MakeSectionLabel(Loc.T("Model_LiveSection"));
        header.Margin = new Thickness(14, 19, 0, 4);
        root.Children.Add(header);

        // The card and its footer are rebuilt when the service changes: its key field, models and note differ.
        var body = new StackPanel();
        root.Children.Add(body);
        var on = config.LiveOn;
        var service = config.LiveService;
        var model = config.LiveModel;
        var hostedName = AccountClient.Last?.Live;
        // Signed in with Mars-Live and no own realtime provider yet: the picker starts on Mars-Live.
        bool NoOwnProvider() => LiveVideo.Services.All(s => LiveVideo.Provider(config, s.Kind) == null);
        if (hostedName != null && !on && NoOwnProvider()) service = LiveVideo.Hosted;
        // Opened from the menu for a service with no key: start on it, with the hint showing.
        var asked = LiveVideo.Requested;
        LiveVideo.Requested = null;
        if (asked != null)
        {
            service = asked;
            var models = LiveVideo.ServiceOf(service).Models;
            if (!models.Contains(model)) model = models[0];
            ScrollToWhenLaidOut(header);
        }
        PasswordBox keyBox = new();
        string KeyName() => LiveVideo.Name(config, service);

        void Render()
        {
            body.Children.Clear();
            var hosted = service == LiveVideo.Hosted;
            var doubao = service == LiveVideo.Doubao.Kind;
            var s = LiveVideo.ServiceOf(service);
            var hint = new TextBlock
            {
                Text = Loc.T(hosted ? "Model_LiveNeedsPlan" : doubao ? "Model_LiveNeedsKeyDoubao" : "Model_LiveNeedsKey"),
                FontSize = 11, TextWrapping = TextWrapping.Wrap,
                Foreground = new SolidColorBrush(Microsoft.UI.Colors.Red)
            };
            var keyRow = ModelPane.KeyRow(KeyName(), out keyBox, () => { });
            // The hint is a row of the card: hidden, its row and the divider above it go too, so the card ends at
            // "Live model" as on macOS (an empty 31 DIP row was left there before).
            var hidden = new List<UIElement>();
            void ShowNeed()
            {
                var need = hosted ? hostedName == null : (on || service == asked) && keyBox.Password.Length == 0 && !LiveVideo.HasKey(config, service);
                var v = need ? Visibility.Visible : Visibility.Collapsed;
                hint.Visibility = v;
                foreach (var e in hidden) e.Visibility = v;
            }
            keyBox.PasswordChanged += (_, _) => ShowNeed();
            var liveSwitch = WindowChrome.MakeMacSwitch(on, v => { on = v; ShowNeed(); });
            List<string> kinds = [.. LiveVideo.Services.Select(x => x.Kind)];
            List<string> labels = [Loc.T("Model_LiveServiceGemini"), Loc.T("Model_LiveServiceDoubao")];
            if (hostedName != null || hosted)
            {
                kinds.Insert(0, LiveVideo.Hosted);
                labels.Insert(0, $"{hostedName ?? LiveVideo.HostedFallbackName} · {Loc.T("Model_LiveCloud")}");
            }
            var servicePopup = WindowChrome.MakeMacPopup([.. labels], Math.Max(0, kinds.IndexOf(service)), i =>
            {
                var picked = kinds[Math.Max(0, i)];
                if (picked == service) return;
                service = picked;
                var models = LiveVideo.ServiceOf(service).Models;
                if (service != LiveVideo.Hosted && !models.Contains(model)) model = models[0];
                body.DispatcherQueue.TryEnqueue(Render);
            });

            List<UIElement> rows = [
                WindowChrome.MakeLabeledRow(Loc.T("Model_LiveSwitch"), liveSwitch),
                WindowChrome.MakeLabeledRow(Loc.T("Model_LiveService"), servicePopup)
            ];
            if (!hosted)
            {
                var modelPopup = WindowChrome.MakeMacPopup(s.Models, Math.Max(0, Array.IndexOf(s.Models, model)), i => model = s.Models[i]);
                rows.Add(WindowChrome.MakeLabeledRow(Loc.T(doubao ? "Model_LiveKeyDoubao" : "Model_LiveKey"), keyRow));
                rows.Add(WindowChrome.MakeLabeledRow(Loc.T("Model_LiveModel"), modelPopup));
            }
            rows.Add(hint);
            var card = WindowChrome.MakeGroupedCard([.. rows]);
            body.Children.Add(card);
            // MakeGroupedCard wraps each row in a Border after a divider: hide both with the hint. Found through the
            // card's children: hint.Parent is not set until the pane is in the visual tree.
            if (card.Child is StackPanel cardRows)
                for (var i = 0; i < cardRows.Children.Count; i++)
                    if (cardRows.Children[i] is Border { Child: var c } row && ReferenceEquals(c, hint))
                    {
                        hidden.Add(row);
                        if (i > 0) hidden.Add(cardRows.Children[i - 1]);
                    }
            ShowNeed();
            body.Children.Add(WindowChrome.MakeGroupFooter(Loc.T(hosted ? "Model_LiveNoteHosted" : doubao ? "Model_LiveNoteDoubao" : "Model_LiveNote")));
        }

        Render();
        // The pane may open before any account call answered: read it once and rebuild if Mars-Live came or went.
        _ = Task.Run(async () =>
        {
            AccountStatus? status = null;
            try { status = await AccountClient.Status(); } catch { return; }
            if (status.Live == hostedName) return;
            body.DispatcherQueue.TryEnqueue(() =>
            {
                hostedName = status.Live;
                if (hostedName != null && !on && NoOwnProvider()) service = LiveVideo.Hosted;
                Render();
            });
        });

        return () =>
        {
            if (service != LiveVideo.Hosted && keyBox.Password.Trim().Length > 0) ModelKeys.Save(KeyName(), keyBox.Password);
            config.LiveOn = on;
            config.LiveService = service;
            config.LiveModel = model;
            config.LiveAskedKey = asked;
            // Live video is the built-in planner: an "MCP agent only" decider would never run it.
            if (on && config.Decider == "mcp") config.Decider = "local";
        };
    }
}
