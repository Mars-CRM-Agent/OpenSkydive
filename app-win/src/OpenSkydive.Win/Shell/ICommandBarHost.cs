namespace OpenSkydive.Win.Shell;

/// <summary>
/// Contract between the app shell (tray, hotkeys, protocol, onboarding) and the command bar / companion surfaces.
/// </summary>
public interface ICommandBarHost
{
    bool IsVisible { get; }
    void Toggle();
    /// <summary>A tray-icon click at <paramref name="anchor"/> (screen pixels): the bar flies out of the icon or back into it.</summary>
    void ToggleFromIcon((int X, int Y)? anchor);
    void Show(bool takeFocus = true);
    void Hide();
    void StopRun();
    void ApplyScale(double scale);
    void ShowPreview(string surface);
    /// <summary>Opens the bar and starts one voice take (<c>--show voice</c>), or voice mode (<c>--show voice-mode</c>).</summary>
    void ShowVoiceTake(bool continuous = false);
    /// <summary>Scripted end-to-end check (<c>--run "&lt;instruction&gt;"</c>, as on macOS): the bar opens without focus and sends the instruction.</summary>
    void Run(string instruction);
}

internal sealed class NoOpCommandBarHost : ICommandBarHost
{
    public bool IsVisible => false;
    public void Toggle() { }
    public void ToggleFromIcon((int X, int Y)? anchor) { }
    public void Show(bool takeFocus = true) { }
    public void Hide() { }
    public void StopRun() { }
    public void ApplyScale(double scale) { }
    public void ShowPreview(string surface) { }
    public void ShowVoiceTake(bool continuous = false) { }
    public void Run(string instruction) { }
}
