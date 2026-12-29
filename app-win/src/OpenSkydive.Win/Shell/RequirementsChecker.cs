using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace OpenSkydive.Win.Shell;

public sealed class RequirementsReport
{
    public bool HelperFound { get; set; }
    public string HelperPath { get; set; } = "";
    public bool HelperAnswers { get; set; }
    public string HelperVersion { get; set; } = "";
    public bool InteractiveSession { get; set; }
    public int SessionId { get; set; }
    public bool NormalIntegrity { get; set; }
    public string IntegrityLevel { get; set; } = "unknown";
    public bool MicDeviceFound { get; set; }
    public bool MicPrivacyAllowed { get; set; } = true;
    public bool MicScripted { get; set; }
    public bool MicReady => MicScripted || (MicDeviceFound && MicPrivacyAllowed);
    public bool AntigravityFound { get; set; }
    public string AntigravityPath { get; set; } = "";

    public bool AllReady => HelperFound && InteractiveSession && NormalIntegrity;
    public bool VoiceReady => AllReady && MicReady;
}

/// <summary>
/// Checks Windows runtime requirements (no TCC on Windows): native helper presence and pipe health,
/// interactive desktop session, normal (medium) integrity level, and Antigravity CLI availability.
/// </summary>
public static class RequirementsChecker
{
    public static async Task<RequirementsReport> CheckAsync(CancellationToken ct = default)
    {
        var report = new RequirementsReport();
        var helper = FindHelper();
        report.HelperFound = helper != null;
        report.HelperPath = helper ?? "";

        var agy = ConnectedAgentsStore.FindAntigravityBinary();
        report.AntigravityFound = agy != null;
        report.AntigravityPath = agy ?? "";

        var scriptedVoice = Environment.GetEnvironmentVariable("OPENSKYDIVE_VOICE_FILE");
        report.MicScripted = !string.IsNullOrWhiteSpace(scriptedVoice) && File.Exists(scriptedVoice);
        report.MicDeviceFound = MicrophonePresent();
        report.MicPrivacyAllowed = IsMicrophonePrivacyAllowed();

        var pipeHealth = await ProbeHelperPipeAsync(ct);
        if (pipeHealth != null)
        {
            report.HelperAnswers = true;
            report.HelperVersion = pipeHealth.Version ?? "";
            report.InteractiveSession = pipeHealth.Interactive;
            report.SessionId = pipeHealth.Session;
            report.IntegrityLevel = pipeHealth.Integrity ?? "unknown";
            report.NormalIntegrity = IsUsableIntegrity(report.IntegrityLevel);
            return report;
        }

        // Fall back to checking the current desktop app's own session & integrity when helper isn't running yet.
        report.SessionId = GetCurrentSessionId();
        report.InteractiveSession = report.SessionId > 0;
        report.IntegrityLevel = GetCurrentIntegrityLevel();
        report.NormalIntegrity = IsUsableIntegrity(report.IntegrityLevel);
        return report;
    }

    /// <summary>
    /// Medium (standard user) and high (built-in Administrator, UAC off, or elevated launch)
    /// both work with openskydive-native.exe; only low/system/unknown block desktop control.
    /// </summary>
    public static bool IsUsableIntegrity(string? level) =>
        string.Equals(level, "medium", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(level, "high", StringComparison.OrdinalIgnoreCase);

    public static string? FindHelper()
    {
        var candidates = new List<string>();
        var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_NATIVE_APP");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env);

        var script = ServiceSupervisor.FindServiceScript();
        if (!string.IsNullOrEmpty(script))
        {
            var repoRoot = Path.GetDirectoryName(Path.GetDirectoryName(script));
            if (!string.IsNullOrEmpty(repoRoot))
                candidates.Add(Path.Combine(repoRoot, "native-win", "target", "release", "openskydive-native.exe"));
        }

        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        candidates.Add(Path.Combine(local, "Programs", "OpenSkydive", "openskydive-native.exe"));
        candidates.Add(Path.Combine(AppContext.BaseDirectory, "openskydive-native.exe"));
        return candidates.FirstOrDefault(File.Exists);
    }

    private sealed class HelperHealthDto
    {
        public bool Ok { get; set; }
        public string? Version { get; set; }
        public int Session { get; set; }
        public bool Interactive { get; set; }
        public string? Integrity { get; set; }
    }

    private static async Task<HelperHealthDto?> ProbeHelperPipeAsync(CancellationToken ct)
    {
        var pipeName = $"openskydive-native-{Environment.UserName}";
        try
        {
            using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
            await pipe.ConnectAsync(500, ct);
            var req = Encoding.UTF8.GetBytes("{\"id\":1,\"op\":\"health\"}\n");
            await pipe.WriteAsync(req, ct);
            await pipe.FlushAsync(ct);
            using var reader = new StreamReader(pipe, Encoding.UTF8, leaveOpen: true);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(1000);
            var line = await reader.ReadLineAsync(timeoutCts.Token);
            if (string.IsNullOrWhiteSpace(line)) return null;
            var dto = JsonSerializer.Deserialize<HelperHealthDto>(line, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            return dto?.Ok == true ? dto : null;
        }
        catch { return null; }
    }

    private static int GetCurrentSessionId()
    {
        return ProcessIdToSessionId((uint)Environment.ProcessId, out var sid) ? (int)sid : 0;
    }

    private static string GetCurrentIntegrityLevel()
    {
        if (!OpenProcessToken(GetCurrentProcess(), 0x0008 /* TOKEN_QUERY */, out var token))
            return "unknown";
        try
        {
            GetTokenInformation(token, 25 /* TokenIntegrityLevel */, 0, 0, out var len);
            if (len == 0) return "unknown";
            var buf = Marshal.AllocHGlobal((int)len);
            try
            {
                if (!GetTokenInformation(token, 25, buf, len, out _)) return "unknown";
                var sidPtr = Marshal.ReadIntPtr(buf);
                var subAuthCount = Marshal.ReadByte(GetSidSubAuthorityCount(sidPtr));
                var rid = (uint)Marshal.ReadInt32(GetSidSubAuthority(sidPtr, (uint)(subAuthCount - 1)));
                return rid switch
                {
                    < 0x2000 => "low",
                    < 0x3000 => "medium",
                    < 0x4000 => "high",
                    _ => "system"
                };
            }
            finally { Marshal.FreeHGlobal(buf); }
        }
        finally { CloseHandle(token); }
    }

    public static void OpenMicrophoneSettings()
    {
        try
        {
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("ms-settings:privacy-microphone") { UseShellExecute = true });
        }
        catch { }
    }

    /// <summary>A microphone is connected and enabled (via winmm or Core Audio WASAPI).</summary>
    public static bool MicrophonePresent()
    {
        try
        {
            if (waveInGetNumDevs() > 0) return true;
        }
        catch { return true; }
        return OpenSkydive.CommandBar.WasapiCapture.HasActiveCaptureDevice();
    }

    /// <summary>One-line summary of winmm, WASAPI and privacy state for support logs.</summary>
    public static string DescribeMicrophoneState()
    {
        uint winmmDevs = 0;
        try { winmmDevs = waveInGetNumDevs(); } catch { }
        return $"winmmDevs={winmmDevs} privacy={IsMicrophonePrivacyAllowed()} {OpenSkydive.CommandBar.WasapiCapture.ProbeSummary()}";
    }

    /// <summary>
    /// Windows lets desktop apps use the microphone: Settings › Privacy &amp; security › Microphone has neither
    /// "Microphone access" (device-wide), "Let apps access your microphone" nor "Let desktop apps access your
    /// microphone" off. When it is off, recording gets only silence and no error.
    /// </summary>
    public static bool IsMicrophonePrivacyAllowed()
    {
        try
        {
            using var device = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone");
            if (string.Equals(device?.GetValue("Value") as string, "Deny", StringComparison.OrdinalIgnoreCase)) return false;
            using var root = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone");
            var globalVal = root?.GetValue("Value") as string;
            if (string.Equals(globalVal, "Deny", StringComparison.OrdinalIgnoreCase)) return false;

            using var desktop = root?.OpenSubKey("NonPackaged");
            var desktopVal = desktop?.GetValue("Value") as string;
            if (string.Equals(desktopVal, "Deny", StringComparison.OrdinalIgnoreCase)) return false;
        }
        catch { }
        return true;
    }

    [DllImport("winmm.dll")] private static extern uint waveInGetNumDevs();
    [DllImport("kernel32.dll")] private static extern bool ProcessIdToSessionId(uint pid, out uint sessionId);
    [DllImport("kernel32.dll")] private static extern nint GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint handle);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool OpenProcessToken(nint proc, uint access, out nint token);
    [DllImport("advapi32.dll", SetLastError = true)] private static extern bool GetTokenInformation(nint token, int infoClass, nint buf, uint len, out uint retLen);
    [DllImport("advapi32.dll")] private static extern nint GetSidSubAuthorityCount(nint sid);
    [DllImport("advapi32.dll")] private static extern nint GetSidSubAuthority(nint sid, uint subAuthority);
}
