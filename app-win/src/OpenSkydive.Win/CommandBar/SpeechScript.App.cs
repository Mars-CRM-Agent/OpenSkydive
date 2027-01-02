using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

public static partial class SpeechScript
{
    public static string Normalize(string text) =>
        Normalize(text, Loc.CurrentLanguage, AppPrefs.Shared.SpeechLanguage);
}
