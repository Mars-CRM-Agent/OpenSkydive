using OpenSkydive.CommandBar;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// Voice mode that starts by itself, once the service answers /health (Mars Voice and local models stream through
/// the service): the scripted end-to-end check (like the macOS --voice), fed from OPENSKYDIVE_VOICE_FILE instead of
/// the microphone, and Settings > Voice "Start voice mode when OpenSkydive opens" (macOS VoiceOnLaunch).
/// </summary>
public sealed partial class ShellApp
{
    void StartScriptedVoice() => WhenServiceUp(host =>
    {
        host.Window.Show(takeKey: false);
        host.Window.Model.StartVoice(continuous: true);
    });

    /// <summary>At launch, at sign-in too (StartupRegistrar), voice mode starts the way a voice-key tap starts it,
    /// once per launch. What a tap meets (signed out, no microphone, no credits, offline) is handled the way a tap
    /// handles it; Mars Voice bills nothing until its gate hears speech (src/voice/gate.js).</summary>
    void StartVoiceOnLaunch() => WhenServiceUp(host =>
    {
        var model = host.Window.Model;
        if (model.IsListening || model.Phase == HudPhase.Running || model.Consent is not null) return;
        CrashLog.Write("voice mode on launch", null);
        model.StartsUnasked = true; // stops after a quiet spell (HudModel.IdleStop.cs)
        host.Window.TapVoiceKey();
    });

    void WhenServiceUp(Action<CommandBarHost> then)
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
            _dispatcher.TryEnqueue(() => { if (CommandBar is CommandBarHost host) then(host); });
        });
    }
}
