using System.Globalization;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.CommandBar;

/// <summary>
/// "I missed that", as macOS <c>ReplyRecall.swift</c>: a short instruction asking for the last reply again ("来不及看",
/// "刚才说什么", "再说一遍", "say that again") shows the most recent result card again instead of starting a task;
/// "上一条回复" steps one reply further back. The card then stays at least <see cref="HoldSeconds"/>, and when the
/// user said it went too fast it also says how to keep results longer. Keep the phrase lists in step with macOS.
/// </summary>
public sealed class ReplyRecall
{
    public enum Ask { TooFast, Again, Earlier }
    public readonly record struct Reply(string Text, bool Ok);

    /// <summary>Replies kept for recall, newest last.</summary>
    public const int Keep = 5;
    /// <summary>A recalled card stays at least this long, whatever the setting.</summary>
    public const int HoldSeconds = 30;

    readonly List<Reply> replies = [];
    int back;
    /// <summary>Seconds the card on screen stays at least (OutputExpiry); 0 for a normal result.</summary>
    public int Hold { get; private set; }

    public void Record(string text, bool ok)
    {
        if (string.IsNullOrEmpty(text)) return;
        replies.Add(new Reply(text, ok));
        if (replies.Count > Keep) replies.RemoveRange(0, replies.Count - Keep);
        back = 0;
        Hold = 0;
    }

    /// <summary>The reply <paramref name="ask"/> wants, or null when there is none (that far back); sets the card's hold.</summary>
    public Reply? Pick(Ask ask)
    {
        if (replies.Count == 0) return null;
        if (ask == Ask.Earlier) { if (back + 1 >= replies.Count) return null; back++; } else back = 0;
        Hold = HoldSeconds;
        return replies[replies.Count - 1 - back];
    }

    public void Release() => Hold = 0;

    static readonly string[] TooFast = ["来不及看", "来不及读", "没来得及", "没看清", "没看到", "看不清", "太快了", "消失太快", "一下就没了",
        "來不及看", "來不及讀", "沒來得及", "沒看清", "沒看到", "看不清", "消失太快", "一下就沒了",
        "toofast", "didntcatch", "missedit", "couldntread", "didntseeit"];
    static readonly string[] Again = ["刚才说什么", "刚才说了什么", "刚刚说什么", "刚刚说了什么", "你说什么", "再说一遍", "再说一次", "重复一遍",
        "刚才的回复", "刚才的结果", "上次的回复", "最近的回复", "再显示一下", "再给我看看",
        "剛才說什麼", "剛才說了什麼", "剛剛說什麼", "你說什麼", "再說一遍", "再說一次", "重複一遍",
        "剛才的回覆", "剛才的結果", "上次的回覆", "最近的回覆", "再顯示一下",
        "saythatagain", "whatdidyousay", "repeatthat", "showthatagain", "lastreply", "showmethelastreply"];
    static readonly string[] Earlier = ["上一条回复", "前一条回复", "更早的回复", "再往前一条", "上一条结果",
        "上一則回覆", "前一則回覆", "更早的回覆", "再往前一則", "上一則結果",
        "previousreply", "earlierreply", "theonebefore"];

    /// <summary>What a short instruction asks for, or null for anything else (a real task is longer or names something to act on).</summary>
    public static Ask? Classify(string said)
    {
        var s = new string(said.ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());
        var cjk = s.Any(c => c is >= '\u3400' and <= '\u9FFF');
        if (s.Length == 0 || s.Length > (cjk ? 14 : 40)) return null;
        if (Earlier.Any(s.Contains)) return Ask.Earlier;
        if (TooFast.Any(s.Contains)) return Ask.TooFast;
        if (Again.Any(s.Contains)) return Ask.Again;
        return null;
    }
}

public sealed partial class HudModel
{
    /// <summary>Recent replies for "say that again" (ReplyRecall).</summary>
    public ReplyRecall Recall { get; } = new();
    /// <summary>A reply was shown again: the output card restarts its countdown.</summary>
    public event Action? Recalled;

    /// <summary>Shows a recent reply again when <paramref name="instruction"/> asks for one; false lets it run as a task.</summary>
    bool RecallReply(string instruction, bool spoken)
    {
        if (Phase is HudPhase.Running or HudPhase.Queued || ReplyRecall.Classify(instruction) is not { } ask) return false;
        if (Recall.Pick(ask) is not { } reply)
        {
            ShowRecalled(Loc.T(ask == ReplyRecall.Ask.Earlier ? "Recall_NoEarlier" : "Recall_None"), ok: true);
            return true;
        }
        var line = reply.Text;
        var seconds = OutputExpiry.Clamp(AppPrefs.Shared.MessageSeconds);
        if (ask == ReplyRecall.Ask.TooFast && seconds < OutputExpiry.Max)
            line += "\n" + Loc.Format("Recall_TooFastHint", seconds.ToString(CultureInfo.InvariantCulture));
        ShowRecalled(line, reply.Ok);
        if (AppPrefs.Shared.SpeakReplies || spoken)
            SpeechOutput.Shared.Speak(reply.Text, AppPrefs.Shared.SpeechLanguage, AppPrefs.Shared.Language);
        return true;
    }

    void ShowRecalled(string line, bool ok)
    {
        OffersSignIn = false;
        OffersSetup = false;
        VoiceFix = SpeechTrouble.None;
        Activity = line;
        transcript.Clear();
        transcript.Add(line);
        OutputOpen = false;
        Phase = ok ? HudPhase.Finished : HudPhase.Failed;
        Notify();
        Recalled?.Invoke();
    }
}
