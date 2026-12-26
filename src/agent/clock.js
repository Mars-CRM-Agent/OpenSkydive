// The computer's clock for a request that asks the time or the date (现在几点, 今天几号, what time is it). The planner
// sees only the apps it reads: on macOS a screenshot often shows the menu bar clock, but on Windows the app states it
// reads hold no clock, so a voice run asked "现在几点" answered "NOT DONE: 无法获取当前时间" (voice-summary bench,
// 2026-12-25, win-loopback2 round 3). The line is added only to a message that asks for it, so other runs read the
// messages they always did.

const ASKS = /几点|时间|时刻|日期|几号|几月|星期几|礼拜几|周几|今天是|现在是|幾點|時間|時刻|幾號|\b(what time|the time|time is it|current time|today'?s date|what day|what date|the date)\b/i;

const two = (n) => String(n).padStart(2, "0");

/** "Local time now: …" for a message that asks the time or date, else "". `now` is injected by tests. */
export function clockLine(text, now = new Date()) {
  if (!ASKS.test(String(text ?? ""))) return "";
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
  const day = now.toLocaleDateString("en-US", { weekday: "long" });
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  return `Local time now: ${date} (${day}) ${two(now.getHours())}:${two(now.getMinutes())}, time zone ${zone}. Answer a question about the time or the date from this line; no app is needed for it.`;
}
