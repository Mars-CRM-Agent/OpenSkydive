using System.Text.Json;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// App-only preferences stored in %LOCALAPPDATA%\OpenSkydive\app-settings.json.
/// Shared service/model settings live in ConfigStore (%APPDATA%\OpenSkydive\config.json).
/// </summary>
public sealed class AppPrefs
{
    public static AppPrefs Shared { get; } = Load();

    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };

    public event Action? Changed;

    public int StoredServicePort { get; set; } = 18790;
    public string ServiceHome { get; set; } = "";
    public bool StartAtLogin { get; set; }
    public bool OnboardingDone { get; set; }
    /// <summary>The edition picked in onboarding: "convenient" (sign in, hosted model), "geek" (own model) or "" until picked.</summary>
    public string Edition { get; set; } = "";
    public string LastSeenWhatsNewVersion { get; set; } = "";
    public string Language { get; set; } = "";
    /// <summary>Ctrl+Alt+Space by default: Microsoft Pinyin and other Chinese input methods own Ctrl+Space.</summary>
    public string LauncherHotkey { get; set; } = ActiveHotkeys.DefaultLauncher;
    /// <summary>1 once launcher moved to Ctrl+Alt+Space (0.1.6); 2 once default voice key moved to LeftAlt.</summary>
    public int ShortcutDefaults { get; set; }
    public string StopHotkey { get; set; } = ActiveHotkeys.DefaultStop;
    public string VoiceKey { get; set; } = ActiveHotkeys.DefaultVoiceKey;
    /// <summary>True once the user explicitly picked a voice key in Settings or by command (prevents default migration from overriding it).</summary>
    public bool VoiceKeyUserChosen { get; set; }
    /// <summary>True after a legacy default LeftCtrl migrated to LeftAlt, until the one-time notice is dismissed.</summary>
    public bool VoiceKeyMigrationNoticePending { get; set; }
    public bool ListenOnOpen { get; set; }
    /// <summary>Voice mode starts when the app opens, as a voice-key tap starts it (ShellApp.StartVoiceOnLaunch). Off by default.</summary>
    public bool VoiceOnLaunch { get; set; }
    /// <summary>What a left click on the tray icon opens, set by talking (change_settings icon_click): "voice" or
    /// "type"; empty (never set, or set back to default) follows ListenOnOpen, as the click always did
    /// (macOS AppSettings.iconClick).</summary>
    public string IconClick { get; set; } = "";
    /// <summary>A tray-icon click starts voice input.</summary>
    public bool IconClickListens => IconClick == "voice" || (IconClick != "type" && ListenOnOpen);
    public double HudScale { get; set; } = 1.0;
    public bool ShowBarTools { get; set; }
    /// <summary>The command bar's position is locked: a drag does not move it (HudWindow.Place). Off by default.</summary>
    public bool BarLocked { get; set; }
    public string SpeechEngine { get; set; } = "windows";
    public string SpeechLanguage { get; set; } = "";
    public string DoubaoAppId { get; set; } = "";
    public string Vocabulary { get; set; } = "";
    public bool VoiceRewrite { get; set; } = true;
    /// <summary>A pointing word heard while listening ("this", "这个") takes a point shot where the pointer is (PointMarks). Off by default since 2026-12-24.</summary>
    public bool PointShots { get; set; }
    /// <summary>A left click while listening also takes a point shot there; the click still reaches the app under it. Off by default since 2026-12-24.</summary>
    public bool PointClickMarks { get; set; }
    /// <summary>1 once both point-shot switches were turned off as the new default (AppPrefs.Load): a switch turned on after that stays on.</summary>
    public int PointMarkDefaults { get; set; }
    /// <summary>How point shots are forwarded when the user asks: "background" (Orca bot or terminal, the model) or "paste" (into the app named).</summary>
    public string PointForwardMode { get; set; } = "background";
    /// <summary>Mars Voice moves to an on-device model when it cannot serve a take (src/voice/fallback.js).</summary>
    public bool VoiceFallback { get; set; } = true;
    /// <summary>With VoiceFallback on, takes start on that on-device model; Mars Voice only without one (src/voice/local-first.js).</summary>
    public bool VoiceLocalFirst { get; set; } = false;
    /// <summary>Voice feedback (HudModel.Speech): on by default since 2026-12-21.</summary>
    public bool SpeakReplies { get; set; }
    /// <summary>Loudness of the live model's voice, 0.1 to 1 (change_settings voice_volume: "小声一点").</summary>
    public double VoiceVolume { get; set; } = 1.0;
    /// <summary>1 once SpeakReplies was turned on as the new default (AppPrefs.Load).</summary>
    public int VoiceFeedbackDefaults { get; set; }
    public bool AutoDownloadUpdates { get; set; } = true;
    /// <summary>Seconds a finished run's result stays on screen before it fades (OutputExpiry, 2–60).</summary>
    public int MessageSeconds { get; set; } = 20;
    /// <summary>1 once MessageSeconds moved from the old 5 s default to 20 s: a value the user picked stays.</summary>
    public int MessageDefaults { get; set; }
    /// <summary>Results show under the command bar or RunBadge, where the user looks (default); off: where the run acted.</summary>
    public bool ResultsAtBar { get; set; } = true;
    /// <summary>Voice mode sends what was heard after this many seconds of quiet (UtterancePause, 1-4; issue #49).</summary>
    public double VoicePause { get; set; } = 2;
    /// <summary>Mars Voice was picked once for this PC (MarsVoice): a later pick of the user's stands.</summary>
    public bool MarsVoiceOffered { get; set; }
    /// <summary>The last account answer (MarsVoice), so a take right after launch already uses Mars Voice.</summary>
    public bool MarsVoiceAvailable { get; set; }
    /// <summary>The credits strip was hidden for this plan period and step (CreditsWatch): "&lt;plan_ends_at&gt;|&lt;band&gt;".</summary>
    public string CreditsStripDismissed { get; set; } = "";
    /// <summary>When the user last saw the credits strip (CreditsWatch): it then rests for a day.</summary>
    public DateTime? CreditsStripSeenAt { get; set; }

    public int ServicePort
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_PORT");
            if (int.TryParse(env, out var p) && p > 0) return p;
            return StoredServicePort > 0 ? StoredServicePort : 18790;
        }
    }

    public static string StateDir
    {
        get
        {
            var env = Environment.GetEnvironmentVariable("OPENSKYDIVE_LOG_DIR");
            if (!string.IsNullOrWhiteSpace(env)) return env;
            var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return Path.Combine(local, "OpenSkydive");
        }
    }

    public static string PrefsPath => Path.Combine(StateDir, "app-settings.json");

    public static double ClampScale(double value) => Math.Round(Math.Clamp(value, 0.7, 1.6), 2);

    public void Save()
    {
        try
        {
            Directory.CreateDirectory(StateDir);
            var tmp = PrefsPath + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(this, JsonOpts));
            File.Move(tmp, PrefsPath, overwrite: true);
        }
        catch { }
        Changed?.Invoke();
    }

    public void RestoreDefaultShortcuts()
    {
        LauncherHotkey = ActiveHotkeys.DefaultLauncher;
        StopHotkey = ActiveHotkeys.DefaultStop;
        VoiceKey = ActiveHotkeys.DefaultVoiceKey;
        VoiceKeyUserChosen = false;
        Save();
    }

    private static AppPrefs Load()
    {
        try
        {
            if (File.Exists(PrefsPath))
            {
                var loaded = JsonSerializer.Deserialize<AppPrefs>(File.ReadAllText(PrefsPath));
                if (loaded != null)
                {
                    loaded.HudScale = ClampScale(loaded.HudScale);
                    // Every saved file holds MessageSeconds; the old default 5 moves to the new one once.
                    if (loaded.MessageDefaults < 1) { if (loaded.MessageSeconds == 5) loaded.MessageSeconds = 20; loaded.MessageDefaults = 1; }
                    loaded.MessageSeconds = Math.Clamp(loaded.MessageSeconds, 2, 60);
                    loaded.VoicePause = OpenSkydive.CommandBar.UtterancePause.Clamp(loaded.VoicePause);
                    ApplyShortcutMigrations(loaded, p =>
                    {
                        try { File.WriteAllText(PrefsPath, JsonSerializer.Serialize(p, JsonOpts)); } catch { }
                    });
                    // 2026-12-21: "Speak replies aloud" became voice feedback, on by default; files saved before it was
                    // offered as such turn it on once.
                    if (loaded.VoiceFeedbackDefaults < 1) { loaded.SpeakReplies = true; loaded.VoiceFeedbackDefaults = 1; }
                    // 2026-12-24: point shots off by default. Every saved file holds both switches (true from older
                    // versions), so they are turned off once and the file is saved; a later pick of the user's stays.
                    int pmd = loaded.PointMarkDefaults; bool ps = loaded.PointShots, pc = loaded.PointClickMarks;
                    if (PointMarkMigration.Apply(ref pmd, ref ps, ref pc)) { loaded.PointMarkDefaults = pmd; loaded.PointShots = ps; loaded.PointClickMarks = pc; try { File.WriteAllText(PrefsPath, JsonSerializer.Serialize(loaded, JsonOpts)); } catch { } }
                    return loaded;
                }
            }
        }
        catch { }
        // First launch: the installer's "Start OpenSkydive when I sign in" choice (the Run value) is the default, so
        // StartupRegistrar.Apply at launch keeps it instead of removing it.
        return new AppPrefs { StartAtLogin = StartupRegistrar.IsEnabled(), ShortcutDefaults = 2, MessageDefaults = 1, SpeakReplies = true, VoiceFeedbackDefaults = 1, PointMarkDefaults = PointMarkMigration.Version };
    }

    /// <summary>
    /// Runs one-time shortcut default migrations:
    /// 1) 0 -> 1: launcher Ctrl+Space -> Ctrl+Alt+Space (Microsoft Pinyin owns Ctrl+Space).
    /// 2) 1 -> 2: voice key LeftCtrl -> LeftAlt for legacy files that never recorded an explicit user pick;
    ///    non-default picks (LeftAlt, RightAlt, RightCtrl, Off) or files with VoiceKeyUserChosen stay untouched.
    /// </summary>
    internal static void ApplyShortcutMigrations(AppPrefs prefs, Action<AppPrefs>? persist = null)
    {
        var sd = prefs.ShortcutDefaults;
        var launcher = prefs.LauncherHotkey;
        var voice = prefs.VoiceKey;
        var chosen = prefs.VoiceKeyUserChosen;
        var notice = prefs.VoiceKeyMigrationNoticePending;
        if (!ShortcutMigration.Apply(ref sd, ref launcher, ref voice, ref chosen, ref notice)) return;
        prefs.ShortcutDefaults = sd;
        prefs.LauncherHotkey = launcher;
        prefs.VoiceKey = voice;
        prefs.VoiceKeyUserChosen = chosen;
        prefs.VoiceKeyMigrationNoticePending = notice;
        persist?.Invoke(prefs);
    }
}
