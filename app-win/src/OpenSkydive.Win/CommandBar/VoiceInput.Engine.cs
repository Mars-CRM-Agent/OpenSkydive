using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

public sealed partial class VoiceInput
{
    string activeEngineLabel = "";

    /// <summary>What the bar shows while this take listens; <see cref="EngineLabelChanged"/> follows a change.</summary>
    public string ActiveEngineLabel
    {
        get => activeEngineLabel;
        private set { if (activeEngineLabel == value) return; activeEngineLabel = value; EngineLabelChanged?.Invoke(); }
    }

    /// <summary>The label changed after <see cref="Start"/> returned, e.g. when Windows speech fell back to a local model.</summary>
    public event Action? EngineLabelChanged;

    /// <summary>The engine a take uses now: (kind, local model id or language tag, Doubao credentials).</summary>
    public static (string Kind, string Arg, DoubaoAsr.Credentials? Creds) Resolve(AppPrefs prefs) =>
        Resolve(prefs, SpeechLanguages.InputLanguage());

    static (string Kind, string Arg, DoubaoAsr.Credentials? Creds) Resolve(AppPrefs prefs, string input)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id)
        {
            var store = LocalVoiceModels.Shared;
            if (store.List is null || store.Model(id)?.Installed == true) return ("local", id, null);
        }
        if (prefs.SpeechEngine == "doubao" && DoubaoToken.Credentials(prefs.DoubaoAppId) is { } creds)
            return ("doubao", "", creds);
        // Mars Voice while the account includes it; signed out or after the plan, Windows speech below.
        if (prefs.SpeechEngine == MarsVoice.Engine && MarsVoice.Available)
            return (MarsVoice.Engine, SpeechLanguages.Resolve(prefs.SpeechLanguage, input), null);
        return ("windows", SpeechLanguages.Resolve(prefs.SpeechLanguage, input), null);
    }

    /// <summary>
    /// The name of the engine picked in the menu when <see cref="Resolve"/> left it for Windows speech (Doubao without an
    /// App ID and Access Token, Mars Voice signed out or past the plan, a local model not installed), else null.
    /// </summary>
    static string? Unready(AppPrefs prefs)
    {
        if (LocalVoiceModels.ModelId(prefs.SpeechEngine) is { } id) return LocalVoiceModels.Shared.Model(id)?.DisplayName ?? id;
        return prefs.SpeechEngine switch
        {
            "doubao" => Loc.T("Voice_DoubaoName"),
            MarsVoice.Engine => Loc.T("Voice_MarsName"),
            _ => null,
        };
    }

    static LocalVoiceModel? InstalledModel() =>
        LocalVoiceModels.Shared.Installed.OrderByDescending(m => m.Recommended).FirstOrDefault();

    static string[] Hotwords(string vocabulary) => Vocabulary.Terms(vocabulary);

    void ReleaseRecognizers()
    {
        var windows = winAsr;
        var sapi = sapiAsr;
        winAsr = null;
        sapiAsr = null;
        if (windows is not null) _ = Task.Run(windows.Dispose);
        if (sapi is not null) _ = Task.Run(sapi.Dispose);
    }
}
