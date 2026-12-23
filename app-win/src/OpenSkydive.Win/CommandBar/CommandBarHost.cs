using OpenSkydive.Design;
using OpenSkydive.Design.Glass;
using OpenSkydive.Win.Shell;
using Microsoft.UI.Xaml;
using Windows.Graphics;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Implements <see cref="ICommandBarHost"/> for the WinUI 3 app shell, bridging tray actions,
/// <c>openskydive://</c> routes, scale updates, and debug preview surfaces to <see cref="HudWindow"/>.
/// </summary>
public sealed class CommandBarHost : ICommandBarHost, IDisposable
{
    readonly HudWindow hud;
    Window? galleryWindow;

    public CommandBarHost(string serviceUrl = "http://127.0.0.1:18790", Action? onOpenSettings = null, Action? onOpenSetup = null)
    {
        hud = new HudWindow(serviceUrl, onOpenSettings, onOpenSetup);
        PairedBar.Attach(hud, serviceUrl, Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread()); // paired apps (docs/clients/pairing.md)
    }

    public HudWindow Window => hud;
    public bool IsVisible => hud.IsVisible;
    public void Toggle() => hud.Toggle();
    public void ToggleFromIcon((int X, int Y)? anchor) => hud.ToggleFromIcon(anchor);
    public void Show(bool takeFocus = true) => hud.Show(takeFocus);
    public void Hide() => hud.Hide();
    public void StopRun() => hud.Model.Stop();
    public void ApplyScale(double scale) => hud.SetScale(scale);

    /// <summary>
    /// <c>--show voice</c>: opens the bar and starts one push-to-talk take once the service answers and the local model
    /// list is read (at most 30 s), so a scripted check sees the engine a real take picks. <c>--show voice-mode</c>
    /// (<paramref name="continuous"/>) starts voice mode instead, as macOS <c>--voice</c>.
    /// </summary>
    public void ShowVoiceTake(bool continuous = false)
    {
        hud.Show(takeKey: false);
        var timer = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().CreateTimer();
        var started = DateTime.UtcNow;
        timer.Interval = TimeSpan.FromMilliseconds(500);
        timer.Tick += (_, _) =>
        {
            var ready = hud.Model.Health is { Ok: true } && LocalVoiceModels.Shared.List is not null;
            if (!ready && DateTime.UtcNow - started < TimeSpan.FromSeconds(30)) { if (hud.Model.Health is { Ok: true }) LocalVoiceModels.Shared.Refresh(); return; }
            timer.Stop();
            hud.Model.StartVoice(continuous);
        };
        timer.Start();
    }

    public void Run(string instruction)
    {
        hud.Show(takeKey: false);
        hud.Model.Text = instruction;
        hud.Model.Submit();
    }

    public void ShowPreview(string surface)
    {
        var key = surface.Trim().ToLowerInvariant();
        if (key is "gallery" or "design-gallery") { ShowGallery(); return; }
        if (key == "companion") { hud.PreviewCompanions(); return; }
        hud.ApplyPreviewState(key);
        hud.Show(takeKey: false);
    }

    public void ShowGallery()
    {
        if (galleryWindow is not null)
        {
            galleryWindow.Activate();
            return;
        }
        galleryWindow = new Window { Title = "OpenSkydive Design Gallery", Content = new DesignGalleryPage() };
        galleryWindow.AppWindow.Resize(new SizeInt32(1100, 680));
        DesignTheme.AttachWindow(galleryWindow);
        galleryWindow.Closed += (_, _) => galleryWindow = null;
        galleryWindow.Activate();
    }

    public void Dispose()
    {
        galleryWindow?.Close();
        galleryWindow = null;
        hud.Dispose();
    }
}
