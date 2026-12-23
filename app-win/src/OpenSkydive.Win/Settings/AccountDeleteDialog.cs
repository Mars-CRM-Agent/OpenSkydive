using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// Settings > Account > "Delete data or account…", as the macOS AccountDeleteSheet.swift (docs/account.md "Deleting
/// your data or your account"): the OpenSkydive data at once, or the whole account after a 7-day cooling period with a
/// code sent to its email or phone. Both need the "cannot be undone" box and a second confirmation, shown in the same
/// dialog (WinUI opens one ContentDialog at a time); a success signs this PC out.
/// </summary>
internal static class AccountDeleteDialog
{
    enum Step { Choose, Confirm, Done }

    public static async Task Show(AccountPane pane, XamlRoot root)
    {
        var body = new StackPanel { Spacing = 12, Width = 460 };
        var data = Choice(Loc.T("Account_DeleteDataTitle"), Loc.T("Account_DeleteDataDetail"), true);
        var account = Choice(Loc.T("Account_DeleteAccountTitle"), Loc.T("Account_DeleteAccountDetail"), false);
        var understood = new CheckBox { Content = Loc.T("Account_DeleteUnderstood") };
        var sentText = WindowChrome.MakeCaption("", 12);
        var codeBox = new TextBox { PlaceholderText = Loc.T("Account_DeleteCode"), Width = 160, HorizontalAlignment = HorizontalAlignment.Left };
        var resend = new HyperlinkButton { Content = Loc.T("Account_DeleteResend") };
        var codeRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Visibility = Visibility.Collapsed };
        codeRow.Children.Add(codeBox);
        codeRow.Children.Add(resend);
        sentText.Visibility = Visibility.Collapsed;
        var warning = new TextBlock { FontSize = 14, FontWeight = FontWeights.SemiBold, TextWrapping = TextWrapping.Wrap, Visibility = Visibility.Collapsed,
            Foreground = new SolidColorBrush(WindowChrome.TextPrimary) };
        var errorText = WindowChrome.MakeCaption("", 12);
        errorText.Foreground = new SolidColorBrush(WindowChrome.Hex(0xFF453A));
        foreach (var e in new UIElement[] { data, account, understood, sentText, codeRow, warning, errorText }) body.Children.Add(e);

        var dialog = new ContentDialog
        {
            XamlRoot = root, RequestedTheme = ElementTheme.Dark, Title = Loc.T("Account_DeleteTitle"),
            Content = new ScrollViewer { Content = body, MaxHeight = 520 },
            CloseButtonText = Loc.T("Account_Cancel"), DefaultButton = ContentDialogButton.Close
        };
        var step = Step.Choose;
        (string Channel, string Target)? sent = null;
        bool Account() => account.IsChecked == true;
        bool NeedsCode() => Account() && sent is { Channel: not "none" };

        void Refresh()
        {
            var choosing = step == Step.Choose;
            data.IsEnabled = account.IsEnabled = understood.IsEnabled = choosing;
            sentText.Visibility = codeRow.Visibility = NeedsCode() && step != Step.Done ? Visibility.Visible : Visibility.Collapsed;
            warning.Visibility = step == Step.Choose ? Visibility.Collapsed : Visibility.Visible;
            dialog.PrimaryButtonText = step switch
            {
                Step.Done => "",
                Step.Confirm => Loc.T("Account_Delete"),
                _ => Account() && sent is null ? Loc.T("Account_DeleteSendCode") : Loc.T("Account_DeleteEllipsis")
            };
            dialog.IsPrimaryButtonEnabled = step == Step.Confirm || (understood.IsChecked == true && (!NeedsCode() || codeBox.Text.Trim().Length > 0));
            dialog.CloseButtonText = Loc.T(step == Step.Done ? "Account_Close" : "Account_Cancel");
        }

        data.Checked += (_, _) => { understood.IsChecked = false; errorText.Text = ""; Refresh(); };
        account.Checked += (_, _) => { understood.IsChecked = false; errorText.Text = ""; Refresh(); };
        understood.Checked += (_, _) => Refresh();
        understood.Unchecked += (_, _) => Refresh();
        codeBox.TextChanged += (_, _) => Refresh();
        resend.Click += async (_, _) => { sent = null; codeBox.Text = ""; await SendCode(); };

        async Task SendCode()
        {
            errorText.Text = "";
            try
            {
                sent = await AccountClient.DeletionCode();
                sentText.Text = sent.Value.Channel == "none" ? "" : Loc.Format("Account_DeleteSent", sent.Value.Target);
            }
            catch (Exception e) { errorText.Text = Message(e); }
            Refresh();
        }

        dialog.PrimaryButtonClick += async (d, args) =>
        {
            args.Cancel = true; // the dialog stays open through every step
            var deferral = args.GetDeferral();
            d.IsPrimaryButtonEnabled = false;
            errorText.Text = "";
            if (step == Step.Choose && Account() && sent is null) await SendCode();
            else if (step == Step.Choose)
            {
                step = Step.Confirm;
                warning.Text = Loc.T(Account() ? "Account_DeleteAccountConfirm" : "Account_DeleteDataConfirm");
            }
            else
            {
                try
                {
                    var r = Account() ? await AccountClient.DeleteAccount(codeBox.Text.Trim()) : await AccountClient.DeleteData();
                    step = Step.Done;
                    warning.Text = r.Deleted == "account"
                        ? Loc.Format("Account_DeleteAccountDone", r.PurgeAfter is { Length: >= 10 } p ? p[..10] : "—")
                        : Loc.T("Account_DeleteDataDone");
                    pane.Apply(r.Status);
                }
                catch (Exception e) { step = Step.Choose; errorText.Text = Message(e); }
            }
            Refresh();
            deferral.Complete();
        };
        Refresh();
        await dialog.ShowAsync();
    }

    static RadioButton Choice(string title, string detail, bool isChecked)
    {
        var text = new StackPanel { Spacing = 2 };
        text.Children.Add(new TextBlock { Text = title, FontSize = 14, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush(WindowChrome.TextPrimary) });
        text.Children.Add(new TextBlock { Text = detail, FontSize = 12, TextWrapping = TextWrapping.Wrap, MaxWidth = 420, Foreground = new SolidColorBrush(WindowChrome.TextSecondary) });
        return new RadioButton { GroupName = "osd-delete", Content = text, IsChecked = isChecked };
    }

    /// <summary>The service's refusal in the interface language for the codes a user can act on, else its own words.</summary>
    static string Message(Exception e) => (e as AccountException)?.Code switch
    {
        "verification_required" => Loc.T("Account_DeleteNeedCode"),
        "otp_expired" or "invalid_credentials" or "auth_identity_mismatch" => Loc.T("Account_DeleteBadCode"),
        "unreachable" => Loc.T("Account_DeleteUnreachable"),
        _ => e.Message
    };
}
