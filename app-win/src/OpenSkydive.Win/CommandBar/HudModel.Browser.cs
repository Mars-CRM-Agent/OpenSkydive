using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// The output card's browser offer (issue #65), as macOS <c>OutputCard.turnOn</c>: the offer stays until it is used or
/// the card is closed (OutputExpiry holds it), and once that browser is on the card drops the offer, whether the user
/// turned it on from the card or in Settings › Browsers.
/// </summary>
public sealed partial class HudModel
{
    void OnBrowserChanged(string id, bool on) => dispatcher.TryEnqueue(() =>
    {
        if (!on || OffersBrowser != id) return;
        OffersBrowser = null;
        Notify();
    });
}
