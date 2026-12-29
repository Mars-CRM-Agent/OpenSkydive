using Microsoft.UI.Dispatching;
using OpenSkydive.Win.Settings;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The credits left on the account's plan, for the strip under the command bar (CreditsStrip), as the macOS
/// CreditsWatch.swift. Below half of the plan's credits the strip offers a top-up (the same plan bought again adds its
/// credits to what is left, docs/account.md "Plans") and the plans dialog. The service re-reads the account from the
/// server only when asked, so this asks: when the bar opens (at most once a minute) and every 5 minutes. Once the user
/// has seen the strip (the bar closed while it showed), it rests for a day, except when credits run out. Signed out,
/// the install's free credits show from the start with Sign in (which brings the 2,000-credit trial).
/// </summary>
public static class CreditsWatch
{
    /// <summary>The strip shows below this share of the plan's credits.</summary>
    public const double Threshold = 0.5;
    /// <summary>The strip and the gap above it (40 DIP capsule, 8 DIP gap).</summary>
    public const double RowHeight = 48;
    /// <summary>After the user has seen the strip once, it stays away this long (founder 2026-12-19: do not nag).</summary>
    public static readonly TimeSpan Rest = TimeSpan.FromHours(24);

    static DispatcherQueue? dispatcher;
    static DispatcherQueueTimer? timer;
    static DateTime lastRefresh = DateTime.MinValue;
    static List<AccountPlan> plans = [];
    static bool livePlans;
    static string[] cnyMethods = [];
    static bool previewing;
    static bool barOpen, shownThisOpening;

    /// <summary>The share of the plan's credits left (0..1) while under the threshold and not hidden; null hides the strip.</summary>
    public static double? Left { get; private set; }
    public static AccountStatus Status { get; private set; } = AccountStatus.SignedOut;
    public static bool Busy { get; private set; }
    /// <summary>Opens Settings › Account with the plans dialog (ShellApp).</summary>
    public static Action OpenPlans { get; set; } = () => { };
    /// <summary>Opens Settings › Account, for Sign in on the free-credits strip (HudWindow).</summary>
    public static Action OpenAccount { get; set; } = () => { };
    /// <summary>The strip counts the install's free credits (signed out), not a plan's.</summary>
    public static bool Free => !Status.SignedIn;
    /// <summary>Raised on the UI thread when the strip's content changes.</summary>
    public static event Action? Changed;

    public static void Start(DispatcherQueue queue)
    {
        dispatcher = queue;
        Poke(force: true);
        if (timer is not null) return;
        timer = queue.CreateTimer();
        timer.Interval = TimeSpan.FromMinutes(5);
        timer.Tick += (_, _) => Poke(force: true);
        timer.Start();
    }

    /// <summary>The bar opened: re-read the account from the server unless that happened in the last minute.</summary>
    /// <summary>A read that fails (the service still starting) leaves no refresh time and tries again in 3 s, up to
    /// <paramref name="retries"/> times, so the strip (free credits on a fresh install) shows once the service answers.</summary>
    public static async void Poke(bool force = false, int retries = 20)
    {
        if (dispatcher is null || (!force && DateTime.UtcNow - lastRefresh < TimeSpan.FromMinutes(1))) return;
        lastRefresh = DateTime.UtcNow;
        try
        {
            var s = await AccountClient.Status();
            Post(s);
            Post(await AccountClient.Refresh()); // signed out too: gets or re-reads the free credits
            if (plans.Count == 0 && Left is not null)
            {
                var r = await AccountClient.Plans();
                plans = r.Plans;
                livePlans = r.Live;
                cnyMethods = r.CnyMethods;
                Post(Status);
            }
        }
        catch
        {
            // The service is starting or stopped: keep the last answer and ask again shortly.
            lastRefresh = DateTime.MinValue;
            if (retries > 0) { await Task.Delay(3000); Poke(force: true, retries: retries - 1); }
        }
    }

    static void Post(AccountStatus s)
    {
        if (dispatcher is { } q && !q.HasThreadAccess) q.TryEnqueue(() => Update(s));
        else Update(s);
    }

    public static void Update(AccountStatus s)
    {
        Status = s;
        var threshold = s.SignedIn ? Threshold : 1.01; // free credits show from the first one spent
        Left = Share(s) is { } share && share < threshold && !Dismissed(s, share) && !Resting(share) ? share : null;
        ReportShown();
        Changed?.Invoke();
    }

    /// <summary>The bar opened (HudWindow.Show): the strip, now or once the refresh brings it, counts as shown.</summary>
    public static void BarOpened()
    {
        barOpen = true;
        ReportShown();
    }

    /// <summary>One credits_strip_shown per bar opening that showed the strip, for a plan's credits only.</summary>
    static void ReportShown()
    {
        if (!barOpen || shownThisOpening || previewing || Free || Left is null) return;
        shownThisOpening = true;
        PurchaseFunnel.Send("credits_strip_shown", StripProps());
    }

    static System.Text.Json.Nodes.JsonObject StripProps() => PurchaseFunnel.Strip(Band(Share(Status) ?? 0), Status.Plan);

    /// <summary>The plans dialog from the strip (its "Plans", or a Top up that needs a choice), recorded for the funnel.</summary>
    public static void ShowPlans()
    {
        PurchaseFunnel.PlansOpened(PurchaseFunnel.StripEntry(Share(Status)));
        OpenPlans();
    }

    /// <summary>The strip was seen less than Rest ago; "used up" always shows, since hosted models then stop.</summary>
    static bool Resting(double share) =>
        share > 0 && AppPrefs.Shared.CreditsStripSeenAt is { } seen && DateTime.UtcNow - seen < Rest;

    /// <summary>The bar closed: a strip that showed counts as seen and rests for a day (HudWindow.Hide).</summary>
    public static void BarClosed()
    {
        barOpen = shownThisOpening = false;
        if (Left is null || previewing) return;
        AppPrefs.Shared.CreditsStripSeenAt = DateTime.UtcNow;
        AppPrefs.Shared.Save();
        Left = null;
        Changed?.Invoke();
    }

    /// <summary>The share of the running plan's credits left, or null (signed out, no plan, no limit known).</summary>
    public static double? Share(AccountStatus s) =>
        s.SignedIn
            ? s.Plan is not null && s.CreditsLimit is > 0 and var limit ? Math.Clamp((limit - (s.CreditsUsed ?? 0)) / limit, 0, 1) : null
            : s.FreeLimit is > 0 and var free ? Math.Clamp((free - (s.FreeUsed ?? 0)) / free, 0, 1) : null;

    /// <summary>Steps the strip comes back at after a dismiss: under half, a fifth, a twentieth, and used up.</summary>
    public static int Band(double share) => share <= 0 ? 0 : share < 0.05 ? 5 : share < 0.2 ? 20 : 50;

    static string Key(AccountStatus s, double share) => $"{s.PlanEndsAt ?? "-"}|{Band(share)}";
    static bool Dismissed(AccountStatus s, double share) => AppPrefs.Shared.CreditsStripDismissed == Key(s, share);

    public static void Dismiss()
    {
        if (Share(Status) is not { } share) return;
        AppPrefs.Shared.CreditsStripDismissed = Key(Status, share);
        if (!previewing) AppPrefs.Shared.CreditsStripSeenAt = DateTime.UtcNow;
        AppPrefs.Shared.Save();
        Left = null;
        Changed?.Invoke();
    }

    /// <summary>The plan "Top up" buys: the running paid plan again, or Starter (the smallest) during the free trial.</summary>
    public static string TopUpPlanId => Status.Plan is "starter" or "pro" or "max" ? Status.Plan : "starter";
    public static AccountPlan? TopUpPlan => plans.FirstOrDefault(p => p.Id == TopUpPlanId);

    /// <summary>Checkout for the top-up plan in the browser; opens the plans dialog when CNY offers WeChat/Alipay.</summary>
    public static async void TopUp()
    {
        if (Busy) return;
        PurchaseFunnel.Send("credits_strip_topup_click", StripProps());
        if (AccountDialogs.Currency == "CNY" && livePlans && cnyMethods.Contains("wechat_pay")) { ShowPlans(); return; }
        Busy = true;
        Changed?.Invoke();
        try { AccountPane.Open(await AccountClient.CheckoutUrl(TopUpPlanId, AccountDialogs.Currency)); }
        catch { ShowPlans(); }
        finally { Busy = false; Changed?.Invoke(); }
    }

    /// <summary>A preview for captures (`--show credits`): 45% of a Pro plan left.</summary>
    public static void Preview(double share = 0.45)
    {
        Status = AccountStatus.SignedOut with { SignedIn = true, Plan = "pro", CreditsUsed = 2690 * (1 - share), CreditsLimit = 2690 };
        Left = share;
        previewing = true;
        Changed?.Invoke();
    }
}
