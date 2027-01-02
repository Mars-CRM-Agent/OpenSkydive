using System.Runtime.InteropServices;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Converts recognized Simplified Chinese speech text to Traditional Chinese when the UI is zh-Hant
/// and speech language is automatic or Traditional Chinese, so local models and cloud engines that
/// emit Simplified characters follow the user's Traditional Chinese script.
/// </summary>
public static partial class SpeechScript
{
    const uint LCMAP_TRADITIONAL_CHINESE = 0x04000000;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int LCMapStringEx(
        string lpLocaleName,
        uint dwMapFlags,
        string lpSrcStr,
        int cchSrc,
        char[]? lpDestStr,
        int cchDest,
        IntPtr lpVersionInformation,
        IntPtr lpReserved,
        IntPtr sortHandle);

    public static bool PrefersTraditional(string? uiLanguage, string? speechLanguage)
    {
        if (!string.Equals(uiLanguage, "zh-Hant", StringComparison.OrdinalIgnoreCase)) return false;
        var s = (speechLanguage ?? "").Trim().ToLowerInvariant();
        if (s.Length == 0) return true;
        if (s.StartsWith("zh-hans") || s.StartsWith("zh-cn") || s.StartsWith("zh-sg")) return false;
        return s.StartsWith("zh");
    }

    public static string Normalize(string text, string? uiLanguage, string? speechLanguage)
    {
        if (string.IsNullOrEmpty(text) || !PrefersTraditional(uiLanguage, speechLanguage)) return text;
        return ToTraditional(text);
    }

    // Win32 LCMapStringEx is character-based and leaves one-to-many characters (e.g. 于->於, 后->後,
    // 里->裡, 么->麼, 发->發, 复->複/覆) unmapped; fix the most common phrases after LCMapStringEx.
    static readonly (string From, string To)[] PhraseFixes =
    [
        ("等于", "等於"), ("关于", "關於"), ("对于", "對於"), ("属于", "屬於"), ("由于", "由於"),
        ("至于", "至於"), ("大于", "大於"), ("小于", "小於"), ("基于", "基於"), ("位于", "位於"),
        ("处于", "處於"), ("用于", "用於"), ("便于", "便於"), ("易于", "易於"), ("利于", "利於"),
        ("终于", "終於"), ("于是", "於是"), ("關於", "關於"), ("對於", "對於"), ("屬於", "屬於"),
        ("由於", "由於"), ("至於", "至於"), ("處於", "處於"), ("終於", "終於"),
        ("關于", "關於"), ("對于", "對於"), ("屬于", "屬於"), ("處于", "處於"), ("終于", "終於"),
        ("然后", "然後"), ("之后", "之後"), ("以后", "以後"), ("最后", "最後"), ("后面", "後面"),
        ("這裡", "這裡"), ("这里", "這裡"), ("這里", "這裡"), ("那里", "那裡"), ("哪里", "哪裡"), ("里面", "裡面"), ("裡面", "裡面"),
        ("什么", "什麼"), ("怎么", "怎麼"), ("这么", "這麼"), ("那么", "那麼"),
        ("甚麼", "什麼"), ("這么", "這麼"), ("發送", "發送"), ("发送", "發送"), ("发现", "發現"), ("发生", "發生"),
        ("複製", "複製"), ("复制", "複製"), ("回覆", "回覆"), ("回复", "回覆"), ("重複", "重複"), ("重复", "重複"),
    ];

    public static string ToTraditional(string text)
    {
        if (string.IsNullOrEmpty(text)) return text;
        var len = LCMapStringEx("zh-TW", LCMAP_TRADITIONAL_CHINESE, text, text.Length, null, 0, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        var mapped = text;
        if (len > 0)
        {
            var buf = new char[len];
            var written = LCMapStringEx("zh-TW", LCMAP_TRADITIONAL_CHINESE, text, text.Length, buf, len, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            if (written > 0) mapped = new string(buf, 0, written);
        }
        foreach (var (from, to) in PhraseFixes)
        {
            if (from != to && mapped.Contains(from, StringComparison.Ordinal))
                mapped = mapped.Replace(from, to, StringComparison.Ordinal);
        }
        return mapped;
    }
}
