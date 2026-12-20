using OpenSkydive.CommandBar;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Scripted end-to-end check (like the macOS --voice): voice mode in the command bar, fed from
/// OPENSKYDIVE_VOICE_FILE instead of the microphone. It starts once the service answers /health, since
/// Mars Voice and local models stream through the service.
/// </summary>
public sealed partial class ShellApp
{
    void StartScriptedVoice()
    {
        var url = $"http://127.0.0.1:{AppPrefs.Shared.ServicePort}/health";
        _ = Task.Run(async () =>
        {
            using var http = new HttpClient(new SocketsHttpHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(2) };
            for (var i = 0; i < 60; i++)
            {
                try { if ((await http.GetAsync(url)).IsSuccessStatusCode) break; } catch { }
                await Task.Delay(500);
            }
            _dispatcher.TryEnqueue(() =>
            {
                if (CommandBar is not CommandBarHost host) return;
                host.Window.Show(takeKey: false);
                host.Window.Model.StartVoice(continuous: true);
            });
        });
    }
}
