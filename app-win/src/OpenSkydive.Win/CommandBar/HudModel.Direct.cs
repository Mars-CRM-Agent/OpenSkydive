using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Voice-direct (LiveAudio.cs, src/agent/voice-direct.js): the service starts the run itself when the realtime
/// session hears the take, so the bar never submits text for it. It follows that run as it follows a typed one:
/// running phase, then the run's events by id. As the macOS HUDModel+LiveAudio.swift does for a "start" dispatch.
/// </summary>
public sealed partial class HudModel
{
    void DirectStarted(string id)
    {
        if (Phase != HudPhase.Running) Begin(Loc.T("Bar_Planning"));
        Started(id);
        Notify();
    }
}