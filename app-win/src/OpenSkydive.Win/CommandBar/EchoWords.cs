using System.Text.RegularExpressions;

namespace OpenSkydive.Win.CommandBar;

/// <summary>Words of a partial take that are the user's own, not an echo of what the voice just said
/// (<see cref="SpeechOutput.BargeIn"/>). Units are CJK characters one by one and Latin words or numbers whole (as
/// src/agent/voicecmd.js units). Each counts once, and CJK numerals never count: a recognizer hearing the voice through
/// the speaker often writes 已 as 一, 是 as 四 or 时 as 十 ("已打开计算器，已将" was heard as "一打开计算器，一将").</summary>
public static class EchoWords
{
    static readonly Regex Unit = new(@"[\u3400-\u9fff]|[a-z0-9]+", RegexOptions.Compiled);
    static readonly HashSet<string> Numerals = "零〇一二两三四五六七八九十百千万亿".Select(c => c.ToString()).ToHashSet();

    public static IEnumerable<string> Units(string text) => Unit.Matches(text.ToLowerInvariant()).Select(m => m.Value);

    public static HashSet<string> Own(string partial, IEnumerable<string> said)
    {
        var heard = said.SelectMany(Units).ToHashSet();
        return Units(partial).Where(u => !heard.Contains(u) && !Numerals.Contains(u)).ToHashSet();
    }
}
