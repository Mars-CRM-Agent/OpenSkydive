using System.Text.Json.Nodes;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The dialog behind "Add a relay" and Edit on a relay card, as the macOS RelaySheet.swift: name, base URL, API format
/// (detect, OpenAI or Anthropic), API key, model (with the names the last test listed), coordinates and a fallback;
/// Test connection through the service; Save, or Save and use, which switches only when the service's test passes and
/// otherwise keeps the dialog open on the reason. The key goes to the service (provider-keys.json), never config.json.
/// </summary>
internal static class RelayDialog
{
    static readonly string[] Formats = ["auto", "openai", "anthropic"];

    /// <summary>Shows the dialog; true when something was saved. When <paramref name="preset"/> is true, fields are pre-filled for a new entry.</summary>
    public static async Task<bool> Show(XamlRoot xamlRoot, Uri service, RelayProvider? existing, List<string> names, bool preset = false)
    {
        var editing = existing is not null && !preset;
        var others = names.Where(n => n != existing?.Name).ToArray();
        var nameBox = WindowChrome.MakeMacTextField(existing?.Name ?? "", "my-relay", 260);
        nameBox.IsEnabled = !editing;
        var urlBox = WindowChrome.MakeMacTextField(existing?.BaseUrl ?? "", "https://relay.example.com/v1", 260);
        var modelBox = WindowChrome.MakeMacTextField(existing?.Model ?? "", "gpt-4o", 200);
        // Set PlaceholderForeground directly on this dialog's TextBoxes so empty fields read as muted grey
        // like PasswordBox and macOS (MacField only sets the resource brush, which ContentDialog overrides).
        var mutedPlaceholder = new SolidColorBrush(Windows.UI.Color.FromArgb(110, 255, 255, 255));
        nameBox.PlaceholderForeground = mutedPlaceholder;
        urlBox.PlaceholderForeground = mutedPlaceholder;
        modelBox.PlaceholderForeground = mutedPlaceholder;
        var keyBox = OpenSkydive.Design.Controls.MacField.Apply(new PasswordBox
        {
            Width = 260, FontSize = 13, MinHeight = 22, UseSystemFocusVisuals = false,
            PlaceholderText = Loc.T(existing is { Key: not "none" } ? "Relay_KeyReplace" : "Relay_KeyPaste"),
        }, WindowChrome.TextPrimary);
        var format = existing?.Format ?? "auto";
        var formatHost = new ContentControl();
        void FormatPopup()
        {
            var popup = WindowChrome.MakeMacPopup(
                [Loc.T("Relay_FormatAuto"), Loc.T("Relay_FormatOpenAIFull"), Loc.T("Relay_FormatAnthropicFull")], Array.IndexOf(Formats, format), i => format = Formats[i]);
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(popup, Loc.T("Relay_Format"));
            formatHost.Content = popup;
        }
        FormatPopup();
        var convention = existing?.Convention ?? "pixels";
        var convPopup = WindowChrome.MakeMacPopup(ConfigStore.Conventions, Math.Max(0, Array.IndexOf(ConfigStore.Conventions, convention)), i => convention = ConfigStore.Conventions[i]);
        var fallbacks = existing?.Fallbacks ?? [];
        var fallback = fallbacks.FirstOrDefault() ?? "";
        var fbItems = new[] { Loc.T("Relay_FallbackNone") }.Concat(others).ToArray();
        var fbPopup = WindowChrome.MakeMacPopup(fbItems, Math.Max(0, Array.IndexOf(others, fallback) + 1), i => fallback = i == 0 ? "" : others[i - 1]);

        // Fields carry their label as their accessible name (screen readers, UI automation).
        static void Named(FrameworkElement e, string key, string id)
        {
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(e, Loc.T(key));
            Microsoft.UI.Xaml.Automation.AutomationProperties.SetAutomationId(e, id);
        }
        Named(nameBox, "Relay_Name", "relay-name"); Named(urlBox, "Relay_BaseUrl", "relay-base-url"); Named(keyBox, "Relay_ApiKey", "relay-key");
        Named(modelBox, "Relay_Model", "relay-model"); Named(convPopup, "Relay_Coordinates", "relay-coordinates"); Named(fbPopup, "Relay_Fallback", "relay-fallback");
        var pick = WindowChrome.MakeMacButton(Loc.T("Relay_Pick"), () => { });
        pick.Visibility = Visibility.Collapsed;
        var modelRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
        modelRow.Children.Add(modelBox); modelRow.Children.Add(pick);
        var result = new StackPanel { Spacing = 4 };
        // A text mark while a request runs (no ProgressRing: this app uses none elsewhere).
        var busy = new TextBlock { Text = "…", FontSize = 13, Foreground = new SolidColorBrush(WindowChrome.TextSecondary), Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };

        JsonObject Body()
        {
            var chain = new JsonArray();
            if (fallback.Length > 0)
                foreach (var f in new[] { fallback }.Concat(fallbacks.Where(f => f != fallback && f != nameBox.Text.Trim()))) chain.Add(f);
            var b = new JsonObject
            {
                ["name"] = nameBox.Text.Trim(), ["base_url"] = urlBox.Text.Trim(), ["model"] = modelBox.Text.Trim(),
                ["convention"] = convention, ["format"] = format, ["fallbacks"] = chain,
            };
            if (keyBox.Password.Trim().Length > 0) b["api_key"] = keyBox.Password.Trim();
            return b;
        }

        void ShowTest(RelayTest? t)
        {
            result.Children.Clear();
            if (t is null) { result.Children.Add(Text(Loc.T("Relay_NoAnswer"), WindowChrome.StatusRed)); return; }
            if (t.Ok == true)
            {
                var fmt = Loc.T(t.Format == "anthropic" ? "Relay_FormatAnthropic" : "Relay_FormatOpenAI");
                result.Children.Add(Text($"{Loc.Format("Relay_ConnectedIn", t.Ms ?? 0)} · {fmt}", WindowChrome.StatusGreen));
                // Detected: show the format that answered, and save that one.
                if (format == "auto" && t.Format is { } f) { format = f; FormatPopup(); }
            }
            else result.Children.Add(RelayParts.TestNote(t, modelBox.Text.Trim()));
            if (t.Models is { Count: > 0 } ids)
            {
                var menu = new MenuFlyout();
                foreach (var id in ids) { var item = new MenuFlyoutItem { Text = id }; item.Click += (_, _) => modelBox.Text = id; menu.Items.Add(item); }
                pick.Flyout = menu;
                pick.Visibility = Visibility.Visible;
            }
        }

        var testRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        testRow.Children.Add(WindowChrome.MakeMacButton(Loc.T("Relay_TestConnection"), async () =>
        {
            busy.Visibility = Visibility.Visible;
            ShowTest(await RelayClient.Test(service, Body()));
            busy.Visibility = Visibility.Collapsed;
        }));
        testRow.Children.Add(busy);

        var body = new StackPanel { Spacing = 10, Width = 500 };
        body.Children.Add(WindowChrome.MakeCaption(Loc.T("Relay_SheetIntro"), 13));
        body.Children.Add(WindowChrome.MakeGroupedCard([
            WindowChrome.MakeLabeledRow(Loc.T("Relay_Name"), nameBox),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_BaseUrl"), urlBox),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_Format"), formatHost),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_ApiKey"), keyBox),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_Model"), modelRow),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_Coordinates"), convPopup),
            WindowChrome.MakeLabeledRow(Loc.T("Relay_Fallback"), fbPopup),
        ]));
        body.Children.Add(WindowChrome.MakeCaption(Loc.T("Relay_KeyNote"), 11));
        body.Children.Add(testRow);
        body.Children.Add(result);

        var titleText = editing ? Loc.Format("Relay_EditTitle", existing!.Name) : Loc.T("Relay_Add");
        object dialogTitle = titleText;
        if (preset && existing?.Format == "openai")
        {
            var header = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 10, VerticalAlignment = VerticalAlignment.Center };
            header.Children.Add(VoiceParts.BrandTile("openai"));
            header.Children.Add(new TextBlock { Text = titleText, VerticalAlignment = VerticalAlignment.Center });
            dialogTitle = header;
        }
        var dialog = new ContentDialog
        {
            XamlRoot = xamlRoot, RequestedTheme = ElementTheme.Dark,
            Title = dialogTitle,
            Content = new ScrollViewer { Content = body, MaxHeight = 560 },
            PrimaryButtonText = Loc.T("Relay_SaveUse"), SecondaryButtonText = Loc.T("Relay_Save"), CloseButtonText = Loc.T("Relay_Cancel"),
            DefaultButton = ContentDialogButton.Primary,
        };
        var saved = false;
        async Task Save(ContentDialogButtonClickEventArgs args, bool use)
        {
            var deferral = args.GetDeferral();
            busy.Visibility = Visibility.Visible;
            var b = Body();
            if (use) b["use"] = true;
            var r = await RelayClient.Set(service, b);
            busy.Visibility = Visibility.Collapsed;
            var typedKey = keyBox.Password.Trim().Length > 0;
            if (r is null || r.Error is not null)
            {
                result.Children.Clear();
                result.Children.Add(Text(r is null ? Loc.T("Relay_NoAnswer") : RelayParts.InputError(r) ?? "", WindowChrome.StatusRed));
                args.Cancel = true;
            }
            else
            {
                saved = true;
                // A key typed here replaces one pasted under Provider earlier, as the service now uses this one.
                if (typedKey) ModelKeys.Delete(nameBox.Text.Trim());
                if (use && r.Switched is null)
                {
                    // Saved, not switched: the test failed. Keep the dialog open on what went wrong.
                    ShowTest(r.Test);
                    nameBox.IsEnabled = false;
                    keyBox.Password = "";
                    args.Cancel = true;
                }
            }
            deferral.Complete();
        }
        dialog.PrimaryButtonClick += async (_, a) => await Save(a, true);
        dialog.SecondaryButtonClick += async (_, a) => await Save(a, false);
        await dialog.ShowAsync();
        return saved;
    }

    static TextBlock Text(string text, Windows.UI.Color color) =>
        new() { Text = text, FontSize = 12, Foreground = new SolidColorBrush(color), TextWrapping = TextWrapping.Wrap };
}
