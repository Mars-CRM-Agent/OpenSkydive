// Send logs to support while the local service is down (issue #157). The upload normally goes through the service
// (POST /account/logs); when nothing answers on its port, the app runs the service's own one-shot command
// `node bin/openskydive.js logs` (src/account/offline-logs.js), which reads and redacts the same files, uses the same
// device token and posts to the same endpoint. Nothing more is collected than through the service.
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OpenSkydive.Win.Shell;

public static class OfflineLogs
{
    /// <summary>The files the upload would send, as GET /account/logs.</summary>
    public static async Task<List<AccountFile>> Files()
    {
        using var doc = await Run(["--preview"], null);
        if (!doc.RootElement.TryGetProperty("files", out var files) || files.ValueKind != JsonValueKind.Array) return [];
        return [.. files.EnumerateArray().Select(f => new AccountFile(
            f.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() ?? "" : "",
            f.TryGetProperty("bytes", out var b) && b.ValueKind == JsonValueKind.Number ? b.GetInt64() : 0))];
    }

    /// <summary>Uploads them with the note; the support ticket id, as POST /account/logs.</summary>
    public static async Task<string> Send(string note, string client)
    {
        using var doc = await Run([], new JsonObject { ["note"] = note, ["client"] = client }.ToJsonString());
        return doc.RootElement.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String ? id.GetString() ?? "" : "";
    }

    /// <summary>The diagnostic ID, as GET /account/diag-id.</summary>
    public static async Task<string> DiagnosticId()
    {
        using var doc = await Run(["--diag-id"], null);
        return doc.RootElement.TryGetProperty("id", out var id) && id.ValueKind == JsonValueKind.String ? id.GetString() ?? "" : "";
    }

    static async Task<JsonDocument> Run(string[] args, string? stdin)
    {
        var node = ServiceSupervisor.FindNodeBinary();
        var script = ServiceSupervisor.FindServiceScript();
        if (node == null || script == null) throw new AccountException(Loc.T("Service_NotFound"));
        var psi = new ProcessStartInfo
        {
            FileName = node,
            WorkingDirectory = Path.GetDirectoryName(Path.GetDirectoryName(script)) ?? AppContext.BaseDirectory,
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardInputEncoding = new UTF8Encoding(false)
        };
        psi.ArgumentList.Add(script);
        psi.ArgumentList.Add("logs");
        foreach (var a in args) psi.ArgumentList.Add(a);
        using var proc = Process.Start(psi) ?? throw new AccountException(Loc.T("Account_NoAnswer"));
        ChildJob.Adopt(proc);
        await proc.StandardInput.WriteAsync(stdin ?? "");
        proc.StandardInput.Close();
        var outTask = proc.StandardOutput.ReadToEndAsync();
        var errTask = proc.StandardError.ReadToEndAsync();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        try { await proc.WaitForExitAsync(cts.Token); }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch { }
            throw new AccountException(Loc.T("Account_NoAnswer"));
        }
        var last = (await outTask).Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).LastOrDefault() ?? "";
        _ = await errTask;
        JsonDocument? doc = null;
        try { doc = JsonDocument.Parse(last); } catch (JsonException) { }
        if (doc == null) throw new AccountException(Loc.T("Account_NoAnswer"));
        var r = doc.RootElement;
        if (proc.ExitCode == 0 && r.ValueKind == JsonValueKind.Object && !r.TryGetProperty("error", out _)) return doc;
        string S(string k) => r.ValueKind == JsonValueKind.Object && r.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
        var message = S("message");
        var code = S("error");
        doc.Dispose();
        throw new AccountException(message.Length > 0 ? message : Loc.T("Account_NoAnswer"), code.Length > 0 ? code : null);
    }
}
