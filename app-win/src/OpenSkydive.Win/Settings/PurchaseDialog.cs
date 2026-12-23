using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media.Imaging;
using OpenSkydive.Design.Motion;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win.Settings;

/// <summary>
/// The purchase page, as the macOS AccountPlansSheet.swift: one plan at a time in the website's pricing look, with the
/// plan and the payment way chosen in the page, one main button, and checkout in the browser. While the service watches
/// the order the page waits, then shows that it was paid. The free trial comes first: signed out, the main button starts
/// it; during the trial the page shows the credits left, and the plan says how many credits it adds to them.
/// </summary>
internal sealed class PurchaseDialog
{
    readonly AccountPane pane;
    readonly ContentDialog dialog;
    readonly ScrollViewer middle = new() { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Disabled, IsTabStop = true, UseSystemFocusVisuals = false };
    readonly StackPanel foot = new() { Spacing = 10 };
    readonly Border banner = new() { Padding = new Thickness(14, 10, 14, 10), CornerRadius = new CornerRadius(12), Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Danger, 0.12)), Visibility = Visibility.Collapsed };
    AccountPlansResult offer = new([], false, []);
    int picked;
    bool opening, closed;
    /// <summary>Counts checkouts, so a watch that ends after the user went back changes nothing.</summary>
    int order;
    PurchaseTabs? tabs;
    PurchasePlanCard? card;
    PurchaseMethods? methods;
    PurchaseButton? pay;

    AccountStatus Status => pane.Current;
    AccountPlan Plan => offer.Plans[picked];
    /// <summary>Before sign-in, or while the trial still has credits: the trial is the main choice.</summary>
    bool TrialFirst => !Status.SignedIn || Status.TrialCreditsLeft is not null;

    PurchaseDialog(AccountPane pane, XamlRoot root)
    {
        this.pane = pane;
        var page = new Grid { Width = 432, RowSpacing = 14, MaxHeight = Math.Max(320, root.Size.Height - 72) };
        foreach (var height in new[] { GridLength.Auto, new GridLength(1, GridUnitType.Star), GridLength.Auto }) page.RowDefinitions.Add(new RowDefinition { Height = height });
        page.Children.Add(Header());
        Grid.SetRow(middle, 1);
        page.Children.Add(middle);
        Grid.SetRow(foot, 2);
        page.Children.Add(foot);
        dialog = new ContentDialog
        {
            XamlRoot = root, RequestedTheme = ElementTheme.Dark, Content = page, Background = PurchaseStyle.Brush(PurchaseStyle.Stage),
            BorderBrush = PurchaseStyle.Brush(PurchaseStyle.Line), CornerRadius = new CornerRadius(16)
        };
        AutomationProperties.SetName(dialog, Loc.T("Account_ChoosePlan"));
        dialog.Resources["ContentDialogTopOverlay"] = PurchaseStyle.Brush(PurchaseStyle.Stage);
        dialog.Resources["ContentDialogMaxHeight"] = 900.0;
        dialog.Opened += (_, _) => Rest();
        dialog.Closed += (_, _) => closed = true;
    }

    public static async Task Show(AccountPane pane, XamlRoot root)
    {
        var page = new PurchaseDialog(pane, root);
        try { page.offer = await AccountClient.Plans(); }
        catch (Exception e) { page.Fail(e.Message); }
        page.Choose();
        await page.dialog.ShowAsync();
    }

    Grid Header()
    {
        var row = new Grid { ColumnSpacing = 10 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.Children.Add(new Image { Width = 26, Height = 26, Source = new BitmapImage(new Uri(Path.Combine(AppContext.BaseDirectory, "Assets", "OpenSkydive.png"))) });
        var title = PurchaseStyle.Label(Loc.T("Account_ChoosePlan"), 17, PurchaseStyle.Text, strong: true);
        title.VerticalAlignment = VerticalAlignment.Center;
        Grid.SetColumn(title, 1);
        row.Children.Add(title);
        var close = PurchaseStyle.Bare(PurchaseStyle.Icon("\uE8BB", 10, PurchaseStyle.Muted), PurchaseStyle.Brush(PurchaseStyle.Chip), 14, () => dialog.Hide());
        close.Width = close.Height = 28;
        AutomationProperties.SetName(close, Loc.T("Account_Close"));
        Grid.SetColumn(close, 2);
        row.Children.Add(close);
        return row;
    }

    /// <summary>Keeps the focus in the page after its content changed, with no ring on the close button; Tab goes on from here.</summary>
    void Rest() => middle.Focus(FocusState.Pointer);

    // Choosing

    void Choose()
    {
        order++;
        var body = new StackPanel { Spacing = 12 };
        foot.Children.Clear();
        if (Trial() is { } trial) body.Children.Add(trial);
        if (offer.Plans.Count > 0)
        {
            // Pro, as the website; the next plan up for someone who already has Pro.
            if (tabs is null) picked = Math.Max(0, offer.Plans.FindIndex(p => p.Id == (Status.Plan == "pro" ? "max" : "pro")));
            tabs = new PurchaseTabs(offer.Plans, picked, Pick);
            card = new PurchasePlanCard();
            ShowPlan(0);
            var ways = Methods();
            methods = new PurchaseMethods(ways, methods is { } last && ways.Contains(last.Selected) ? last.Selected : ways[0]);
            body.Children.Add(tabs.Element);
            body.Children.Add(card.Element);
            body.Children.Add(methods.Element);
            pay = new PurchaseButton("", quiet: TrialFirst, () => _ = Buy(), "purchase-pay");
            Refresh();
        }
        foot.Children.Add(banner);
        if (pay is not null)
        {
            foot.Children.Add(pay.Element);
            var note = PurchaseStyle.Label(Loc.T("Account_NoRenew"), 12, PurchaseStyle.Muted);
            note.HorizontalAlignment = HorizontalAlignment.Center;
            foot.Children.Add(note);
        }
        for (var i = 0; i < body.Children.Count; i++) PurchaseStyle.Rise(body.Children[i], i);
        PurchaseStyle.Rise(foot, body.Children.Count);
        middle.Content = body;
        Rest();
    }

    /// <summary>WeChat Pay only when the live server offers it. US dollars name no way: Stripe offers its own list.</summary>
    string[] Methods() => AccountDialogs.Currency != "CNY" ? ["card"]
        : offer.Live && offer.CnyMethods.Contains("wechat_pay") ? ["wechat_pay", "alipay"] : ["alipay"];

    void Pick(int to)
    {
        if (opening || to == picked) return;
        var direction = to > picked ? 1 : -1;
        picked = to;
        Fail(null);
        tabs!.Select(to);
        ShowPlan(direction);
        Refresh();
    }

    void ShowPlan(int direction)
    {
        var smallest = (Plan.Credits ?? 0) <= offer.Plans.Where(p => p.Credits is > 0).Select(p => p.Credits!.Value).DefaultIfEmpty(0).Min();
        card!.Show(Plan, Status.TrialCreditsLeft, smallest, direction);
    }

    void Refresh()
    {
        var current = Status.Plan == Plan.Id;
        pay!.Set(opening ? Loc.T("Account_PayOpening") : current ? Loc.T("Account_CurrentPlan")
            : Status.SignedIn ? Loc.Format("Account_Pay", AccountDialogs.Price(Plan)) : Loc.T("Account_Buy"), !current && !opening, opening);
    }

    void Fail(string? message)
    {
        if (message is null) { banner.Visibility = Visibility.Collapsed; return; }
        banner.Child = PurchaseStyle.Label(message, 13, PurchaseStyle.Danger);
        SkydiveMotion.Enter(banner, PurchaseStyle.Enter);
    }

    /// <summary>The trial box: how to start it, or what is left of it. Nothing once it is used up or a plan was bought.</summary>
    Border? Trial()
    {
        if (!Status.SignedIn)
            return TrialBox(Loc.T("Account_TrialFirstTitle"), Loc.T("Account_TrialFirstDetail"), Loc.T("Account_StartTrial"), pane.SignInFromPlans);
        if (Status.TrialCreditsLeft is not { } left) return null;
        return TrialBox(Loc.Format("Account_TrialLeft", AccountDialogs.Credits(left)),
            Loc.Format("Account_TrialLeftDetail", Status.PlanEndsAt is { Length: >= 10 } e ? e[..10] : "—"), Loc.T("Account_KeepTrial"), pane.KeepTrial);
    }

    Border TrialBox(string title, string detail, string button, Func<Task> action)
    {
        var words = new Grid { ColumnSpacing = 10 };
        words.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        words.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        var gift = PurchaseStyle.Icon("\uF133", 16, PurchaseStyle.Orange);
        gift.VerticalAlignment = VerticalAlignment.Top;
        words.Children.Add(gift);
        var text = new StackPanel { Spacing = 4 };
        text.Children.Add(PurchaseStyle.Label(title, 14, PurchaseStyle.Text, strong: true));
        text.Children.Add(PurchaseStyle.Label(detail, 12, PurchaseStyle.Muted));
        Grid.SetColumn(text, 1);
        words.Children.Add(text);
        var column = new StackPanel { Spacing = 12 };
        column.Children.Add(words);
        column.Children.Add(new PurchaseButton(button, quiet: false, async () => { dialog.Hide(); await action(); }, "purchase-trial").Element);
        return new Border { Padding = new Thickness(16), CornerRadius = new CornerRadius(18), Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.08)), Child = column };
    }

    // Checkout, then what became of the order

    async Task Buy()
    {
        if (opening) return;
        if (!Status.SignedIn) { dialog.Hide(); await pane.SignInFromPlans(); return; }
        opening = true;
        Fail(null);
        Rest(); // before the button turns off and hands its focus to the close button
        Refresh();
        var paidBefore = Status.PaidOrderNo;
        string? url = null;
        // The service takes a method only where there is a choice: yuan with WeChat Pay on offer.
        try { url = await AccountClient.CheckoutUrl(Plan.Id, AccountDialogs.Currency, Methods().Length > 1 ? methods!.Selected : null); }
        catch (Exception e) { Fail(e.Message); }
        opening = false;
        Refresh();
        if (url is null) return;
        AccountPane.Open(url);
        pane.SetError(null);
        var name = Plan.Name;
        var mine = ++order;
        ShowResult(PurchaseResult.Kind.Waiting, Loc.Format("Account_PaymentWaiting", name), Loc.T("Account_PayAgain"), () => AccountPane.Open(url), back: true);
        _ = pane.WatchPayment();
        while (pane.WatchingPayment && !closed) await Task.Delay(500);
        // An order still pending keeps the page waiting.
        if (closed || order != mine || Status.PendingPlan is not null) return;
        if (Status.PaidOrderNo is { } paid && paid != paidBefore)
            ShowResult(PurchaseResult.Kind.Paid, Loc.Format("Account_PaymentReceived", name), Loc.T("Account_Done"), () => dialog.Hide());
        else ShowResult(PurchaseResult.Kind.Expired, Loc.T("Account_OrderExpired"), Loc.T("Account_PickAgain"), Choose);
    }

    void ShowResult(PurchaseResult.Kind kind, string title, string button, Action action, bool back = false)
    {
        var view = PurchaseResult.Build(kind, title);
        middle.Content = view;
        foot.Children.Clear();
        foot.Children.Add(new PurchaseButton(button, quiet: false, action, "purchase-next").Element);
        if (back)
        {
            var other = PurchaseStyle.Label(Loc.T("Account_OtherPlan"), 13, PurchaseStyle.Muted);
            other.HorizontalAlignment = HorizontalAlignment.Center;
            foot.Children.Add(PurchaseStyle.Bare(other, PurchaseStyle.Brush(Microsoft.UI.Colors.Transparent), 8, Choose));
        }
        SkydiveMotion.Enter(view, PurchaseStyle.Enter);
        SkydiveMotion.Enter(foot, PurchaseStyle.Enter);
        Rest();
    }
}
