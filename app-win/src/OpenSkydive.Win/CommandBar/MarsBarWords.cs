using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The words a command bar a paired app opened (PairedBar, docs/clients/pairing.md) shows for live video: the service's
/// kind only, never its vendor (founder 2026-12-24: from Mars, "Gemini Live · Live video" reads "Live video", Google
/// is not mentioned). The Agent capsule, the Agent menu's live rows, the Voice menu's voice details and the run messages
/// the service sends go through here; a bar the user opened and the Settings window are unchanged. As macOS.
/// </summary>
static class MarsBarWords
{
    /// <summary>The visible bar was opened by a paired app.</summary>
    public static bool Active => PairedBar.Opened;

    static string LiveVideo => Loc.T("Agent_LiveVideo");

    /// <summary>The Agent capsule: a live planner reads "Live video" alone.</summary>
    public static string Agent(ModelStatus m) =>
        Active && MarsBarNames.IsLive(m.Agent?.Kind, m.Agent?.Source) ? LiveVideo : m.AgentLabel;

    /// <summary>A live service row of the Agent menu, numbered in the service order when there are several.</summary>
    public static string LiveRow(DeciderStatus.ProviderInfo p, List<DeciderStatus.ProviderInfo> lives) =>
        Active ? MarsBarNames.Row(Math.Max(0, lives.IndexOf(p)), lives.Count, LiveVideo) : p.Label ?? p.Model;

    /// <summary>A voice's detail in the Voice menu: gender and style, without the provider.</summary>
    public static string? VoiceDetail(VoiceOutput.Voice v) => VoiceOutput.Detail(v, provider: !Active);

    /// <summary>A message the service sends about a run (`final`: the run's answer), its live service named "Live video".</summary>
    public static string? Message(string? text, bool final = false) =>
        !Active || string.IsNullOrEmpty(text) ? text : MarsBarNames.Scrub(text, LiveVideo, final);
}
