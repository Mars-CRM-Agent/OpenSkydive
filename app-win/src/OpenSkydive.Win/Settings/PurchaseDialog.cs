using System.Globalization;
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
    readonly Grid page;
    /// <summary>What another plan costs the user: the days left on the one that runs.</summary>
    readonly TextBlock switchText = PurchaseStyle.Label("", 13, PurchaseStyle.Orange);
    readonly Border switchNote = new() { Height = 0, Opacity = 0 };
    /// <summary>The line under the button: what the plan is, why the payment page did not open, or the way back.</summary>
    readonly Grid under = new() { MinHeight = 18 };
    AccountPlansResult offer = new([], false, []);
    string? failure;
    int picked;
    bool opening, closed;
    /// <summary>Counts checkouts, so a watch that ends after the user went back changes nothing.</summary>
    int order;
    PurchaseTabs? tabs;
    PurchasePlanCard? card;
    PurchaseMethods? methods;
    readonly PurchaseButton pay;
    PurchaseResult? result;
    Action press = () => { };

    AccountStatus Status => pane.Current;
    AccountPlan Plan => offer.Plans[picked];
    /// <summary>Before sign-in, or while the trial still has credits: the trial is the main choice.</summary>
    bool TrialFirst => !Status.SignedIn || Status.TrialCreditsLeft is not null;

    PurchaseDialog(AccountPane pane, XamlRoot root)
    {
        this.pane = pane;
        // The room at the foot belongs to the page: a line that rises into place is cut at the page's own edge.
        page = new Grid { Width = 432, RowSpacing = 10, Padding = new Thickness(0, 0, 0, 14), MaxHeight = Math.Max(320, root.Size.Height - 38) };
        foreach (var height in new[] { GridLength.Auto, new GridLength(1, GridUnitType.Star), GridLength.Auto, GridLength.Auto }) page.RowDefinitions.Add(new RowDefinition { Height = height });
        page.Children.Add(Header());
        Grid.SetRow(middle, 1);
        page.Children.Add(middle);
        pay = new PurchaseButton("", quiet: false, () => press(), "purchase-pay");
        Grid.SetRow(pay.Element, 2);
        page.Children.Add(pay.Element);
        Grid.SetRow(under, 3);
        page.Children.Add(under);
        switchNote.Child = new Border
        {
            Margin = new Thickness(0, 10, 0, 0), Padding = new Thickness(14, 8, 14, 9), CornerRadius = new CornerRadius(12),
            Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.12)), Child = switchText
        };
        dialog = new ContentDialog
        {
            XamlRoot = root, RequestedTheme = ElementTheme.Dark, Content = page, Padding = new Thickness(24, 20, 24, 6), Background = PurchaseStyle.Brush(PurchaseStyle.Stage),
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
        catch (Exception e) { page.failure = Words(e, "Account_PlansFailed"); }
        page.Choose();
        page.Rise();
        page.page.Loaded += (_, _) => Dim(root);
        page.dialog.Opened += (_, _) => Dim(root);
        await page.dialog.ShowAsync();
    }

    /// <summary>On light Windows the layer behind a dialog is white, which washes out this dark window: dark behind this page.</summary>
    static void Dim(XamlRoot root)
    {
        foreach (var layer in Microsoft.UI.Xaml.Media.VisualTreeHelper.GetOpenPopupsForXamlRoot(root))
        {
            layer.RequestedTheme = ElementTheme.Dark;
            if (layer.Child is Microsoft.UI.Xaml.Shapes.Shape shape) shape.Fill = PurchaseStyle.Brush(PurchaseStyle.Alpha(Microsoft.UI.Colors.Black, 0.6));
        }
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

    /// <summary>The reason in the interface's language: the service's own message is English and names internals.</summary>
    static string Words(Exception e, string otherwise) => Loc.T(e is AccountException { Code: "unreachable" } ? "Account_DeleteUnreachable" : otherwise);

    /// <summary>Keeps the focus in the page after its content changed, with no ring on the close button; Tab goes on from here.</summary>
    void Rest() => middle.Focus(FocusState.Pointer);

    // Choosing

    void Choose()
    {
        order++;
        result = null;
        page.MinHeight = 0;
        if (switchNote.Parent is Panel old) old.Children.Remove(switchNote);
        var sections = new StackPanel { Spacing = 10 };
        var body = new StackPanel();
        body.Children.Add(sections);
        if (Trial() is { } trial) sections.Children.Add(trial);
        if (offer.Plans.Count > 0)
        {
            // Pro, as the website; the next plan up for someone who already has Pro.
            if (tabs is null) picked = Math.Max(0, offer.Plans.FindIndex(p => p.Id == (Status.Plan == "pro" ? "max" : "pro")));
            tabs = new PurchaseTabs(offer.Plans, picked, Pick);
            card = new PurchasePlanCard();
            ShowPlan(0);
            var ways = Methods();
            methods = new PurchaseMethods(ways, methods is { } last && ways.Contains(last.Selected) ? last.Selected : ways[0], TrialFirst);
            sections.Children.Add(tabs.Element);
            sections.Children.Add(card.Element);
            sections.Children.Add(methods.Element);
            body.Children.Add(switchNote);
            press = () => _ = Buy();
            pay.Quiet(TrialFirst);
            Refresh();
            Under();
        }
        else
        {
            if (failure is not null) sections.Children.Add(PurchaseStyle.Label(failure, 13, PurchaseStyle.Danger));
            pay.Element.Visibility = under.Visibility = Visibility.Collapsed;
        }
        middle.Content = body;
        Rest();
    }

    /// <summary>The sections rise one after the other when the page opens.</summary>
    void Rise()
    {
        var sections = (StackPanel)((StackPanel)middle.Content).Children[0];
        for (var i = 0; i < sections.Children.Count; i++) PurchaseStyle.Rise(sections.Children[i], i);
        if (switchNote.Child is { } note) PurchaseStyle.Rise(note, sections.Children.Count - 1);
        PurchaseStyle.Rise(pay.Element, sections.Children.Count);
        PurchaseStyle.Rise(under, sections.Children.Count);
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
        pay.Set(opening ? Loc.T("Account_PayOpening") : current ? Loc.T("Account_CurrentPlan")
            : Status.SignedIn ? Loc.Format("Account_Pay", AccountDialogs.Price(Plan)) : Loc.T("Account_Buy"), !current, opening);
        SwitchNote();
    }

    /// <summary>
    /// Another plan replaces the one that runs (the website's order says the same): its days left are not kept. The free
    /// trial, the same plan and a plan that ended lose nothing.
    /// </summary>
    void SwitchNote()
    {
        var days = Status.Plan is { } now && now != "trial" && now != Plan.Id
            && DateTimeOffset.TryParse(Status.PlanEndsAt, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var ends)
            ? (int)Math.Ceiling((ends - DateTimeOffset.UtcNow).TotalDays) : 0;
        if (days > 0)
            switchText.Text = Loc.Format(days == 1 ? "Account_SwitchDropsDay" : "Account_SwitchDrops", offer.Plans.Find(p => p.Id == Status.Plan)?.Name ?? Status.Plan!, days);
        if (days > 0 == switchNote.Height > 0) return;
        switchNote.Child.Measure(new Windows.Foundation.Size(432, double.PositiveInfinity));
        PurchaseStyle.Reveal(switchNote, switchNote.Height, days > 0 ? switchNote.Child.DesiredSize.Height : 0);
    }

    void Fail(string? message)
    {
        if (message == failure) return;
        failure = message;
        Under();
    }

    /// <summary>Fills the line under the button; its place stays the same, so nothing around it moves.</summary>
    void Under()
    {
        FrameworkElement line;
        if (result is not null)
        {
            var other = PurchaseStyle.Label(Loc.T("Account_OtherPlan"), 12, PurchaseStyle.Muted);
            line = PurchaseStyle.Bare(other, PurchaseStyle.Brush(Microsoft.UI.Colors.Transparent), 8, () => _ = PurchaseStyle.Turn(middle, Choose));
        }
        else if (failure is not null)
        {
            var row = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 6 };
            row.Children.Add(PurchaseStyle.Icon("\uE783", 14, PurchaseStyle.Danger));
            var why = PurchaseStyle.Label(failure, 13, PurchaseStyle.Danger);
            AutomationProperties.SetAutomationId(why, "purchase-failure");
            AutomationProperties.SetLiveSetting(why, Microsoft.UI.Xaml.Automation.Peers.AutomationLiveSetting.Assertive);
            row.Children.Add(why);
            line = row;
        }
        else line = PurchaseStyle.Label(Loc.T("Account_NoRenew"), 12, PurchaseStyle.Muted);
        line.HorizontalAlignment = HorizontalAlignment.Center;
        line.VerticalAlignment = VerticalAlignment.Center;
        under.Children.Clear();
        under.Children.Add(line);
        if (page.IsLoaded) PurchaseStyle.Settle(line);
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
        // Words beside the button, as wide as the button leaves them: the box must leave room for every payment way.
        var words = new Grid { ColumnSpacing = 10 };
        words.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        words.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        words.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var gift = PurchaseStyle.Picture("plan-gift", 18);
        gift.VerticalAlignment = VerticalAlignment.Top;
        words.Children.Add(gift);
        var text = new StackPanel { Spacing = 3, VerticalAlignment = VerticalAlignment.Center };
        text.Children.Add(PurchaseStyle.Label(title, 14, PurchaseStyle.Text, strong: true));
        text.Children.Add(PurchaseStyle.Label(detail, 11.5, PurchaseStyle.Muted));
        Grid.SetColumn(text, 1);
        words.Children.Add(text);
        var start = new PurchaseButton(button, quiet: false, async () => { dialog.Hide(); await action(); }, "purchase-trial").Element;
        (start.Width, start.Height, start.VerticalAlignment) = (124, 38, VerticalAlignment.Center);
        Grid.SetColumn(start, 2);
        words.Children.Add(start);
        return new Border { Padding = new Thickness(14, 11, 12, 11), CornerRadius = new CornerRadius(18), Background = PurchaseStyle.Brush(PurchaseStyle.Alpha(PurchaseStyle.Orange, 0.08)), Child = words };
    }

    // Checkout, then what became of the order

    async Task Buy()
    {
        if (opening) return;
        if (!Status.SignedIn) { dialog.Hide(); await pane.SignInFromPlans(); return; }
        opening = true;
        Fail(null);
        Refresh();
        var paidBefore = Status.PaidOrderNo; PurchaseFunnel.PlanPicked(Plan.Id, Methods().Length > 1 ? methods!.Selected : Methods()[0], AccountDialogs.Currency);
        string? url = null;
        // The service takes a method only where there is a choice: yuan with WeChat Pay on offer.
        try { url = await AccountClient.CheckoutUrl(Plan.Id, AccountDialogs.Currency, Methods().Length > 1 ? methods!.Selected : null); }
        catch (Exception e)
        {
            opening = false;
            Refresh();
            Fail(Words(e, "Account_PayFailed"));
            return;
        }
        AccountPane.Open(url);
        pane.SetError(null);
        var name = Plan.Name;
        var mine = ++order;
        await PurchaseStyle.Turn(middle, () => Wait(Loc.Format("Account_PaymentWaiting", name), url));
        opening = false;
        _ = pane.WatchPayment();
        while (pane.WatchingPayment && !closed) await Task.Delay(500);
        // An order still pending keeps the page waiting.
        if (closed || order != mine || Status.PendingPlan is not null) return;
        if (Status.PaidOrderNo is { } paid && paid != paidBefore)
            Settle(PurchaseResult.Kind.Paid, Loc.Format("Account_PaymentReceived", name), Loc.T("Account_Done"), () => dialog.Hide());
        else Settle(PurchaseResult.Kind.Expired, Loc.T("Account_OrderExpired"), Loc.T("Account_PickAgain"), () => _ = PurchaseStyle.Turn(middle, Choose));
    }

    /// <summary>The page keeps its height, so the button stays in its place through every step.</summary>
    void Wait(string title, string url)
    {
        page.MinHeight = page.ActualHeight;
        result = new PurchaseResult(title);
        middle.Content = result.Element;
        press = () => AccountPane.Open(url);
        pay.Quiet(false);
        pay.Set(Loc.T("Account_PayAgain"), enabled: true);
        Under();
        Rest();
    }

    void Settle(PurchaseResult.Kind kind, string title, string button, Action next)
    {
        result!.Settle(kind, title);
        press = next;
        pay.Set(button, enabled: true);
        under.Children.Clear();
        Rest();
    }
}
