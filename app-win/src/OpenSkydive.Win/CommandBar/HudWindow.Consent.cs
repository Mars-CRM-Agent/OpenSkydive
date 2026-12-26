namespace OpenSkydive.CommandBar;

/// <summary>A payment question brings the bar up without taking the keyboard (Enter and Esc stay with the app in front);
/// once it is agreed to, a bar that had stepped aside for the run does so again (macOS HUDController.consentChanged).</summary>
public sealed partial class HudWindow
{
    bool shownForConsent;

    void OnConsentChanged(bool? allowed)
    {
        if (allowed is not { } yes)
        {
            shownForConsent = !visible;
            if (shownForConsent) Show(takeKey: false);
            return;
        }
        var running = Model.Phase == HudPhase.Running;
        if (shownForConsent && (yes || !running))
        {
            if (running) { HideForRun(); runBadge.Sync(running: true); } else Hide();
        }
        shownForConsent = false;
    }
}
