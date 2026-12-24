// Barge-in echo check (EchoWords): the voice heard back through the speaker never stops it, the user talking does.
using OpenSkydive.Win.CommandBar;

var failed = 0;
void Check(bool ok, string what) { Console.WriteLine($"{(ok ? "ok  " : "FAIL")} {what}"); if (!ok) failed++; }
string[] said = ["已打开计算器。已将计算器清零。"];
Check(EchoWords.Own("一打开计算器，一将", said).Count < 2, "已 misheard as 一 is echo");
Check(EchoWords.Own("12乘以8的结果是96", ["12 乘以 8 的结果是 96。"]).Count < 2, "numbers read back are echo");
Check(EchoWords.Own("已打开计算器，别说了", said).Count >= 2, "the user talking over the echo stops it");
Check(EchoWords.Own("停一下", said).Count >= 2, "停一下 stops it");
Check(EchoWords.Own("stop talking", ["Opened Calculator."]).Count >= 2, "English barge-in stops it");
return failed == 0 ? 0 : 1;
