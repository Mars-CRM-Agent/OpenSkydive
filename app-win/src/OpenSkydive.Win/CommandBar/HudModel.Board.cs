using OpenSkydive.Win.Shell;
namespace OpenSkydive.CommandBar;

/// <summary>The screen board's line in the bar (docs/screen-board.md), the twin of HUDModel.boardCleared on macOS.</summary>
public sealed partial class HudModel
{
    /// <summary>
    /// The board was cleared because its page scrolled or moved (BoardWatch): the bar says so in one short line, so the
    /// user knows saying it again redraws it. A wipe the user asked for (Esc) needs no line.
    /// </summary>
    void BoardCleared(BoardWatch.Reason reason)
    {
        if (reason == BoardWatch.Reason.User || Phase == HudPhase.Running) return;
        Phase = HudPhase.Finished;
        // In the language of the result that wrote the board, like its card (Loc.LastAnswer).
        Activity = Loc.Answering(Loc.LastAnswer, () => Loc.T(reason == BoardWatch.Reason.Scrolled ? "Board_Scrolled" : "Board_Moved"));
        Note(Activity);
        Notify();
    }
}
