namespace OpenSkydive.CommandBar;

/// <summary>
/// Keeps the bar's text box and <c>HudModel.Text</c> in step without fighting the person typing.
/// WinUI raises <c>TextBox.TextChanged</c> asynchronously, so for a moment after each key the box already holds the
/// new text while the model still holds the old one. A <c>Refresh</c> in that moment (a health poll, a state change)
/// used to copy the old model text back into the box, which dropped the key and put the caret at the start, so the
/// next keys landed in front of the text. Here the model text is written into the box only when code changed the
/// model (prefill, voice draft, clearing after a submit), never because the box ran ahead of the model.
/// </summary>
public sealed class BarTextSync
{
    /// <summary>The text the box and the model last agreed on.</summary>
    public string Agreed { get; private set; } = "";

    /// <summary>The box reported its text (TextChanged): the model takes it.</summary>
    public string FromBox(string boxText)
    {
        Agreed = boxText;
        return boxText;
    }

    /// <summary>
    /// On a refresh: the text to write into the box, or null to leave the box alone. Only a model text that differs
    /// from the last agreed text is code's own change; a box that merely differs from the model is typing in flight.
    /// </summary>
    public string? ToBox(string boxText, string modelText)
    {
        if (modelText == Agreed) return null;
        Agreed = modelText;
        return boxText == modelText ? null : modelText;
    }
}
