using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

/// <summary>GET /account as the macOS AccountStatus (AccountClient.swift); fields the pane does not show are left out.</summary>
public sealed record AccountStatus(
    bool SignedIn, string? UserId, string? Email, string? Plan, string? PlanEndsAt, double? CreditsUsed, double? CreditsLimit,
    string? HostedModel, bool Voice, bool UseHosted, bool UsageLog, string? PendingPlan, string? PaidPlan)
{
    /// <summary>One-time notices from OpenSkydive not shown yet (NoticeWindow.cs); empty from an older service.</summary>
    public IReadOnlyList<AccountNotice> Notices { get; init; } = [];

    /// <summary>Mars-Live's model name while a plan includes it (`live`, docs/account.md "Mars-Live"): LiveVideoPane.</summary>
    public string? Live { get; init; }

    /// <summary>Signed out: the install's free credits on the hosted default (`free_credits`, docs/account.md "Free credits without signing in").</summary>
    public double? FreeUsed { get; init; }
    public double? FreeLimit { get; init; }

    /// <summary>The free trial runs and has credits left: buying now only adds a plan's credits to these.</summary>
    public double? TrialCreditsLeft => Plan == "trial" && CreditsLimit is > 0 && CreditsLimit.Value - (CreditsUsed ?? 0) is > 0 and var left ? left : null;

    /// <summary>The last paid order's number: the purchase page tells a new payment from an earlier one by it.</summary>
    public string? PaidOrderNo { get; init; }

    public static readonly AccountStatus SignedOut = new(false, null, null, null, null, null, null, null, false, true, false, null, null);

    public static AccountStatus Parse(JsonElement r)
    {
        string? S(JsonElement o, string k) => o.ValueKind == JsonValueKind.Object && o.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        double? D(JsonElement o, string k) => o.ValueKind == JsonValueKind.Object && o.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;
        bool B(string k, bool fallback) => r.TryGetProperty(k, out var v) ? v.ValueKind == JsonValueKind.True || (v.ValueKind != JsonValueKind.False && fallback) : fallback;
        JsonElement O(string k) => r.TryGetProperty(k, out var v) ? v : default;
        var pending = O("pending_order");
        var paid = O("paid_order");
        return new(B("signed_in", false), S(r, "user_id"), S(r, "email"), S(r, "plan"), S(r, "plan_ends_at"),
            D(O("credits"), "used"), D(O("credits"), "limit"), S(r, "hosted_model"), B("voice", false), B("use_hosted", true),
            B("usage_log", false), pending.ValueKind == JsonValueKind.Object ? S(pending, "plan") ?? "" : null,
            paid.ValueKind == JsonValueKind.Object ? S(paid, "plan") ?? "" : null) { PaidOrderNo = S(paid, "order_no"), Notices = AccountNotice.ParseAll(O("notices")), Live = S(r, "live"), FreeUsed = D(O("free_credits"), "used"), FreeLimit = D(O("free_credits"), "limit") };
    }
}

public sealed record AccountPlan(string Id, string Name, double Usd, double? Cny, double? Credits, string[] Features);

public sealed record AccountPlansResult(List<AccountPlan> Plans, bool Live, string[] CnyMethods);

/// <summary>A one-time notice in the interface language: Traditional Chinese, Simplified Chinese or English, then any.</summary>
public sealed record AccountNotice(string Id, string Title, string Body, string? Action)
{
    public static IReadOnlyList<AccountNotice> ParseAll(JsonElement list)
    {
        var lang = Loc.CurrentLanguage;
        string[] wanted = lang.StartsWith("zh-Hant") ? ["zh-TW", "zh-CN", "en"] : lang.StartsWith("zh") ? ["zh-CN", "zh-TW", "en"] : ["en", "zh-CN"];
        var outList = new List<AccountNotice>();
        if (list.ValueKind != JsonValueKind.Array) return outList;
        foreach (var n in list.EnumerateArray())
        {
            if (!n.TryGetProperty("id", out var id) || id.ValueKind != JsonValueKind.String || !n.TryGetProperty("texts", out var texts) || texts.ValueKind != JsonValueKind.Object) continue;
            JsonElement? t = null;
            foreach (var k in wanted) if (texts.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Object) { t = v; break; }
            t ??= texts.EnumerateObject().Select(p => p.Value).FirstOrDefault(v => v.ValueKind == JsonValueKind.Object);
            if (t is not { } text || !text.TryGetProperty("body", out var body) || body.ValueKind != JsonValueKind.String) continue;
            var title = text.TryGetProperty("title", out var tt) && tt.ValueKind == JsonValueKind.String ? tt.GetString()! : "OpenSkydive";
            var action = n.TryGetProperty("action", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() : null;
            outList.Add(new(id.GetString()!, title, body.GetString()!, action));
        }
        return outList;
    }
}

public sealed record AccountFile(string Name, long Bytes);

/// <summary>A refusal from the service; <c>Code</c> is its <c>error</c> code when it sent one (<c>verification_required</c>, <c>unreachable</c>, …).</summary>
public sealed class AccountException(string message, string? code = null) : Exception(message)
{
    public string? Code { get; } = code;
}

/// <summary>The answer of <c>POST /account/delete</c>: what was deleted (<c>data</c> or <c>account</c>), when the account goes, the status.</summary>
public sealed record AccountDeletion(string Deleted, string? PurgeAfter, AccountStatus Status);

/// <summary>
/// Client for the service's optional account routes (src/account/routes.js, docs/account.md), as the macOS
/// AccountClient.swift. Every POST sends JSON (the service refuses anything else with 415) and no Origin header.
/// </summary>
public static class AccountClient
{
    static readonly HttpClient Http = new(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(90) };

    static string Base => $"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/";

    /// <summary>The last status any call returned, for panes that build before their own call answers.</summary>
    public static AccountStatus? Last { get; private set; }

    public static async Task<AccountStatus> Status() => await StatusCall("GET", "account");
    public static async Task<AccountStatus> Refresh() => await StatusCall("POST", "account/refresh", new JsonObject());
    public static async Task<AccountStatus> Logout() => await StatusCall("POST", "account/logout", new JsonObject());
    public static async Task<AccountStatus> UseHosted(bool on) => await StatusCall("POST", "account/hosted", new JsonObject { ["enabled"] = on });
    public static async Task<AccountStatus> UsageLog(bool on) => await StatusCall("POST", "account/usage-log", new JsonObject { ["enabled"] = on });
    public static async Task<AccountStatus> NoticeSeen(string id) => await StatusCall("POST", "account/notices/seen", new JsonObject { ["id"] = id });

    public static async Task<string> LoginUrl(string? returnTo = null) =>
        await StrCall("url", "POST", "account/login", string.IsNullOrEmpty(returnTo) ? new JsonObject() : new JsonObject { ["return_to"] = returnTo });

    public static async Task<string> CheckoutUrl(string plan, string currency, string? method = null)
    {
        var body = new JsonObject { ["plan"] = plan, ["currency"] = currency };
        if (!string.IsNullOrEmpty(method)) body["method"] = method;
        return await StrCall("url", "POST", "account/checkout", body);
    }

    /// <summary>One purchase-funnel event (PurchaseFunnel); the service answers {ok} whatever it keeps.</summary>
    public static async Task Funnel(string name, JsonObject props)
    {
        using var _ = await Call("POST", "account/funnel", new JsonObject { ["name"] = name, ["props"] = props });
    }

    public static async Task<AccountPlansResult> Plans()
    {
        var list = new List<AccountPlan>();
        using var doc = await Call("GET", "account/plans");
        var live = doc.RootElement.TryGetProperty("live", out var l) && l.ValueKind == JsonValueKind.True;
        var cnyMethods = doc.RootElement.TryGetProperty("cny_methods", out var cm) && cm.ValueKind == JsonValueKind.Array
            ? cm.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToArray() : [];
        if (doc.RootElement.TryGetProperty("plans", out var plans) && plans.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in plans.EnumerateArray())
            {
                var features = p.TryGetProperty("features", out var f) && f.ValueKind == JsonValueKind.Array
                    ? f.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToArray() : [];
                double? cny = p.TryGetProperty("cny", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetDouble() : null;
                var usd = p.TryGetProperty("usd", out var u) && u.ValueKind == JsonValueKind.Number ? u.GetDouble() : 0;
                double? credits = p.TryGetProperty("credits", out var cr) && cr.ValueKind == JsonValueKind.Number ? cr.GetDouble() : null;
                list.Add(new(Str(p, "id"), Str(p, "name"), usd, cny, credits, features));
            }
        }
        return new(list, live, cnyMethods);
    }

    /// <summary>The files a log upload sends; read by the service, or without it while it is down (OfflineLogs, #157).</summary>
    public static async Task<List<AccountFile>> LogFiles()
    {
        JsonDocument doc;
        try { doc = await Call("GET", "account/logs"); }
        catch (AccountException e) when (e.Code == NoService) { return await OfflineLogs.Files(); }
        using var _ = doc;
        if (!doc.RootElement.TryGetProperty("files", out var files) || files.ValueKind != JsonValueKind.Array) return [];
        return [.. files.EnumerateArray().Select(f => new AccountFile(Str(f, "name"), f.TryGetProperty("bytes", out var b) && b.ValueKind == JsonValueKind.Number ? b.GetInt64() : 0))];
    }

    public static async Task<string> SendLogs(string note)
    {
        try { return await StrCall("id", "POST", "account/logs", new JsonObject { ["note"] = note, ["client"] = "Windows app" }); }
        catch (AccountException e) when (e.Code == NoService) { return await OfflineLogs.Send(note, "Windows app"); }
    }

    /// <summary>What the tray's "Copy Diagnostic ID" copies (GET /account/diag-id): the User ID signed in, else this install's ID.
    /// Read by the service's own command while the service is down.</summary>
    public static async Task<string> DiagnosticId()
    {
        try { return await StrCall("id", "GET", "account/diag-id"); }
        catch (AccountException e) when (e.Code == NoService) { return await OfflineLogs.DiagnosticId(); }
    }

    /// <summary>The <c>Code</c> of a call nobody answered on the service port (not running, or restarting).</summary>
    public const string NoService = "no_service";

    /// <summary>Deleting from the app (docs/account.md): the OpenSkydive data now, or the whole account after the cooling period.</summary>
    public static Task<AccountDeletion> DeleteData() => Deletion(new JsonObject { ["scope"] = "data" });
    public static Task<AccountDeletion> DeleteAccount(string code) => Deletion(new JsonObject { ["scope"] = "account", ["code"] = code });

    /// <summary>Where the deletion code went: (<c>email</c> or <c>phone</c>, the masked address), or (<c>none</c>, "") when none is needed.</summary>
    public static async Task<(string Channel, string Target)> DeletionCode()
    {
        using var doc = await Call("POST", "account/delete/code", new JsonObject());
        return (Str(doc.RootElement, "channel"), Str(doc.RootElement, "target"));
    }

    static async Task<AccountDeletion> Deletion(JsonObject body)
    {
        using var doc = await Call("POST", "account/delete", body);
        var r = doc.RootElement;
        var status = r.TryGetProperty("status", out var s) && s.ValueKind == JsonValueKind.Object ? AccountStatus.Parse(s) : await Status();
        Last = status;
        var purge = Str(r, "purge_after");
        return new(Str(r, "deleted"), purge.Length > 0 ? purge : null, status);
    }

    static async Task<AccountStatus> StatusCall(string method, string path, JsonObject? body = null)
    {
        using var doc = await Call(method, path, body);
        return Last = AccountStatus.Parse(doc.RootElement);
    }

    static async Task<string> StrCall(string key, string method, string path, JsonObject? body = null)
    {
        using var doc = await Call(method, path, body);
        return Str(doc.RootElement, key);
    }

    static string Str(JsonElement o, string k) => o.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    static async Task<JsonDocument> Call(string method, string path, JsonObject? body = null)
    {
        using var req = new HttpRequestMessage(new HttpMethod(method), Base + path);
        if (body is not null) req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        HttpResponseMessage res;
        try { res = await Http.SendAsync(req); }
        catch (HttpRequestException) { throw new AccountException(Loc.T("Account_NoAnswer"), NoService); }
        catch (Exception) { throw new AccountException(Loc.T("Account_NoAnswer")); }
        var text = await res.Content.ReadAsStringAsync();
        JsonDocument? doc = null;
        try { doc = JsonDocument.Parse(text); } catch (JsonException) { }
        if (res.IsSuccessStatusCode && doc is not null) return doc;
        var obj = doc is not null && doc.RootElement.ValueKind == JsonValueKind.Object;
        var message = obj ? Str(doc!.RootElement, "message") : "";
        var code = obj ? Str(doc!.RootElement, "error") : "";
        doc?.Dispose();
        throw new AccountException(message.Length > 0 ? message : Loc.T("Account_NoAnswer"), code.Length > 0 ? code : null);
    }
}
