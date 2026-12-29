namespace OpenSkydive.Win.Shell;

/// <summary>
/// Pure one-time migration rules for Windows shortcut defaults:
/// 1) 0 -> 1: launcher Ctrl+Space -> Ctrl+Alt+Space (Microsoft Pinyin owns Ctrl+Space).
/// 2) 1 -> 2: voice key LeftCtrl -> LeftAlt for legacy files that never recorded an explicit user pick;
///    non-default picks (LeftAlt, RightAlt, RightCtrl, Off) or files with VoiceKeyUserChosen stay untouched.
/// </summary>
public static class ShortcutMigration
{
    public const string DefaultLauncher = "Ctrl+Alt+Space";
    public const string OldDefaultLauncher = "Ctrl+Space";
    public const string DefaultVoiceKey = "LeftAlt";
    public const string OldDefaultVoiceKey = "LeftCtrl";

    public static bool Apply(
        ref int shortcutDefaults,
        ref string launcherHotkey,
        ref string voiceKey,
        ref bool voiceKeyUserChosen,
        ref bool voiceKeyMigrationNoticePending)
    {
        var changed = false;
        if (shortcutDefaults < 1)
        {
            if (launcherHotkey == OldDefaultLauncher) launcherHotkey = DefaultLauncher;
            shortcutDefaults = 1;
            changed = true;
        }
        if (shortcutDefaults < 2)
        {
            if (!voiceKeyUserChosen)
            {
                if (voiceKey == OldDefaultVoiceKey)
                {
                    voiceKey = DefaultVoiceKey;
                    voiceKeyMigrationNoticePending = true;
                }
                else if (!string.IsNullOrEmpty(voiceKey))
                {
                    voiceKeyUserChosen = true;
                }
            }
            shortcutDefaults = 2;
            changed = true;
        }
        return changed;
    }
}
