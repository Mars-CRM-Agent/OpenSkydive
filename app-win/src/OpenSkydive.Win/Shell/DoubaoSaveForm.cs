namespace OpenSkydive.Win.Shell;

/// <summary>The Save rules of the Doubao card in Settings &gt; Voice (issue #268).</summary>
public static class DoubaoSaveForm
{
    /// <summary>Save is enabled only with a key in the key field, as on macOS (VoiceLocalSection.swift).</summary>
    public static bool CanSave(string? token) => !string.IsNullOrWhiteSpace(token);

    /// <summary>The card's error line after a save: a sentence when Credential Manager refused the key, else none.</summary>
    public static string? ErrorKey(bool writeFailed) => writeFailed ? "Voice_DoubaoSaveFailed" : null;
}
