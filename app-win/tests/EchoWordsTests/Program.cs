// Barge-in echo check (EchoWords): the voice heard back through the speaker never stops it, the user talking does.
using OpenSkydive.CommandBar;

var failed = 0;
void Check(bool ok, string what) { Console.WriteLine($"{(ok ? "ok  " : "FAIL")} {what}"); if (!ok) failed++; }
string[] said = ["已打开计算器。已将计算器清零。"];
Check(EchoWords.Own("一打开计算器，一将", said).Count < 2, "已 misheard as 一 is echo");
Check(EchoWords.Own("12乘以8的结果是96", ["12 乘以 8 的结果是 96。"]).Count < 2, "numbers read back are echo");
Check(EchoWords.Own("已打开计算器，别说了", said).Count >= 2, "the user talking over the echo stops it");
Check(EchoWords.Own("停一下", said).Count >= 2, "停一下 stops it");
Check(EchoWords.Own("stop talking", ["Opened Calculator."]).Count >= 2, "English barge-in stops it");
// ZeroWatch: exact zeros while the speakers play are echo suppression; with them silent for 8 s, a suspect the
// microphone settles (quiet room: start over; room heard: the DSP stopped listening).
var zero = new byte[3200]; var noise = new byte[3200]; noise[10] = 3;
var t0 = new DateTime(2026, 12, 27, 0, 0, 0, DateTimeKind.Utc);
bool Feed(ZeroWatch w, byte[] pcm, bool busy, double from, double to) { var hit = false; for (var s = from; s <= to + 1e-9; s += 0.1) hit = w.Stuck(pcm, busy, t0.AddSeconds(s)); return hit; }
var w1 = new ZeroWatch();
Check(!Feed(w1, zero, true, 0, 30), "zeros while the speakers play (echo suppressed) are never stuck");
var w2 = new ZeroWatch();
Check(!Feed(w2, zero, false, 0, 7.8), "under 8 s of zeros with silent speakers is not yet suspect");
Check(Feed(w2, zero, false, 7.9, 8.1), "8 s of zeros with silent speakers is suspect");
Check(!w2.Clear(true), "suspect and the microphone hears the room: stuck");
var w3 = new ZeroWatch();
Feed(w3, zero, false, 0, 8.1);
Check(w3.Clear(false), "suspect and the microphone hears nothing: a quiet room, all clear");
Check(!w3.Stuck(zero, false, t0.AddSeconds(8.3)), "after a quiet-room clear the watch starts over");
var w4 = new ZeroWatch();
Feed(w4, zero, false, 0, 5); w4.Stuck(noise, false, t0.AddSeconds(5.1));
Check(!Feed(w4, zero, false, 5.2, 12), "one non-zero chunk (room noise passed through) restarts the count");
var w5 = new ZeroWatch();
Feed(w5, zero, false, 0, 6); w5.Stuck(zero, true, t0.AddSeconds(6.1));
Check(!Feed(w5, zero, false, 6.2, 13), "the speakers playing in between restarts the count");
return failed == 0 ? 0 : 1;
