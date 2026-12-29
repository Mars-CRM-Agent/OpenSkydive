using System.Text.RegularExpressions;

namespace OpenSkydive.CommandBar;

/// <summary>Pointing words in a take's text (src/point/deixis.js); "那个，" opening a take is a filler.</summary>
public static class PointWords
{
    static readonly string[] Zh = ["这个", "那个", "这里", "那里", "这儿", "那儿", "这边", "那边", "这块", "那块", "这张", "那张", "此处",
        "這個", "那個", "這裡", "那裡", "這兒", "這邊", "這塊", "這張"];
    static readonly Regex En = new(@"\b(this|these|here|there(?!\s+(is|are|was|were|will|has|have)\b))\b", RegexOptions.IgnoreCase);

    public static int Count(string text)
    {
        var n = 0;
        foreach (var w in Zh) for (var i = text.IndexOf(w, StringComparison.Ordinal); i >= 0; i = text.IndexOf(w, i + w.Length, StringComparison.Ordinal)) n++;
        var t = text.TrimStart();
        if ((t.StartsWith("那个", StringComparison.Ordinal) || t.StartsWith("那個", StringComparison.Ordinal)) && t.Length > 2 && "，, ".Contains(t[2])) n--;
        n += En.Matches(text).Count;
        return Math.Max(0, n);
    }
}

/// <summary>
/// Marking on request (docs/point-shots.md), the Windows twin of src/point/invoke.js and MarkIntent.swift: the
/// command bar takes point shots only after the user asks in words ("标注一下", "我来标注", "圈一下这里", "截图标注",
/// "mark this"), and stops when that request is handled or the user says "关闭标注" / "别标了". A sentence that only
/// mentions marking ("标注功能有问题") asks nothing. test/fixtures/mark-intent.json holds the sentences and sessions
/// all three are checked against (app-win/tests/MarkIntentTests).
/// </summary>
public static class MarkIntent
{
    public enum Kind { Invoke, Exit }

    // 标 inside another word (目标, 坐标, 指标, 商标, 路标, 图标, 鼠标) is not "mark".
    const string NotWord = "(?<![目坐指商路图圖锦錦夺奪达達航鼠招投])";
    static readonly Regex Invoke = Re(
        NotWord + "(标注|標註|标记|標記|标|標)(一下|一下子)",
        "(我来|我來|我要|帮我|幫我|给我|給我|开始|開始|进入|進入|打开|打開)(一下)?(截图|截圖)?(标注|標註|标记|標記)",
        "(标注|標註|标记|標記)(这|這|那|此)",
        "圈(一下|一圈|起来|起來|出|下)",
        "(画|畫)(个|個|一个|一個)?圈",
        "(截图|截圖|截个图|截個圖)(并|並|然后|然後|来|來|再)?(标注|標註|标记|標記)",
        @"\b(let me (mark|annotate)|i'?ll (mark|annotate)|(mark|annotate|circle) (this|that|it|here|there|these)|start (marking|annotating)|screenshot and (mark|annotate)|mark (it|this) up)\b");
    static readonly Regex Exit = Re(
        "(关闭|關閉|停止|退出|取消|结束|結束)(所有|全部|一切)?(的)?(标注|標註|标记|標記)",
        "(别|別|不要|不用|甭)(再)?(标|標|圈)",
        @"\b((stop|quit|end|cancel) (marking|annotating|annotations?|the marks)|no more marks|turn off (the )?(marks|marking|annotations?))\b");
    static readonly Regex Filler = Re(@"[\s\p{P}]", "请|請|吧|啊|呀|哈|嗯|好的|好|一下|现在|現在|帮我|幫我|我来|我來|了", @"\b(please|ok|okay|now)\b");

    static Regex Re(params string[] parts) => new(string.Join("|", parts), RegexOptions.IgnoreCase);

    static int LastAt(Regex re, string s) { var at = -1; foreach (Match m in re.Matches(s)) at = m.Index; return at; }

    static string Blank(Regex re, string s) => re.Replace(s, m => new string(' ', m.Length));

    /// <summary>What the latest of the user's marking words asks for; a stop's own words are blanked first, so
    /// "关闭标注这个" is not read as "标注这个".</summary>
    public static Kind? KindOf(string text)
    {
        int e = LastAt(Exit, text), i = LastAt(Invoke, Blank(Exit, text));
        if (i < 0 && e < 0) return null;
        return e >= i ? Kind.Exit : Kind.Invoke;
    }

    /// <summary>Nothing but a marking request or a stop, with no pointing word: the bar handles it and does not send it.</summary>
    public static bool Bare(string text)
    {
        if (KindOf(text) is null || PointWords.Count(text) > 0) return false;
        return Blank(Filler, Blank(Exit, Blank(Invoke, text))).Trim().Length == 0;
    }
}

/// <summary>
/// One command bar's marking state across takes (src/point/invoke.js MarkSession): Heard on each partial result,
/// Click on each left click, End when a take is handed over, Stop when voice mode ends.
/// </summary>
public sealed class MarkSession
{
    int pointed;

    public bool Armed { get; private set; }

    /// <summary>A take is being heard. A shot that answers outside one has no take end left to fade its ring.</summary>
    public bool Taking { get; private set; }

    public void Begin() => Taking = true;

    /// <summary>Shoot: take a shot where the pointer is. Clear: clear the marks on screen.</summary>
    public (bool Shoot, bool Clear) Heard(string text, bool words)
    {
        Taking = true; // voice mode hears the next request without a new Begin()
        var kind = MarkIntent.KindOf(text);
        if (kind == MarkIntent.Kind.Exit) { Armed = false; return (false, true); }
        if (kind == MarkIntent.Kind.Invoke && !Armed) { Armed = true; pointed = 0; }
        if (!Armed && !words) return (false, false); // a switch the user turned on marks without asking
        var n = PointWords.Count(text);
        if (n <= pointed) return (false, false);
        pointed = n;
        return (true, false);
    }

    public bool Click(bool enabled) => Armed || enabled;

    /// <summary>The take ends with <paramref name="text"/>: true to send it. A bare request ("我来标注") is the bar's
    /// own: marking stays on and it is not sent, even when the user already clicked before it ended; those shots go
    /// with the next take.</summary>
    public bool End(string text)
    {
        pointed = 0;
        Taking = false;
        var s = text.Trim();
        if (s.Length == 0) return false;
        var kind = MarkIntent.KindOf(s);
        var bare = MarkIntent.Bare(s);
        if (kind == MarkIntent.Kind.Exit) { Armed = false; return !bare; }
        if (kind == MarkIntent.Kind.Invoke && bare) { Armed = true; return false; }
        Armed = false;
        return true;
    }

    public void Stop() { Armed = false; pointed = 0; Taking = false; }
}
