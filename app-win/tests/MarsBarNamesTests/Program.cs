using OpenSkydive.CommandBar;

// The live video words of a bar a paired app (Mars) opened: no vendor name anywhere (founder 2026-12-24).
var failures = 0;
void Check(bool cond, string msg) { if (!cond) { failures++; Console.WriteLine($"FAIL: {msg}"); } else Console.WriteLine($"ok: {msg}"); }

// The live service's own errors (src/voice/live.js, src/agent/realtime.js) name no vendor at all.
Check(MarsBarNames.Scrub("Gemini Live: no answer to setup", "实时视频", false) == "实时视频: no answer to setup", "live.js setup timeout");
Check(MarsBarNames.Scrub("Gemini Live: closed during setup (is the key valid?)", "Live video", false) == "Live video: closed during setup (is the key valid?)", "live.js setup close");
Check(MarsBarNames.Scrub("gemini-live: closed (1008 Google says the GEMINI key is invalid)", "Live video", false) == "Live video: closed (1008 Live video says the Live video key is invalid)", "realtime.js close with a vendor reason");
// Elsewhere only the whole name "Gemini Live" changes: a run's answer keeps the model's own words.
Check(MarsBarNames.Scrub("Opened Google Chrome and searched Google", "Live video", true) == "Opened Google Chrome and searched Google", "final answer keeps Google");
Check(MarsBarNames.Scrub("Working · Gemini Live is planning", "Live video", false) == "Working · Live video is planning", "Gemini Live in a status");
Check(MarsBarNames.Scrub("Opened Google Chrome", "Live video", false) == "Opened Google Chrome", "a status that is no live error keeps Google");
Check(MarsBarNames.Scrub("Calculator · open app", "Live video", true) == "Calculator · open app", "other text is unchanged");

// Agent menu rows: one live service reads the word alone, several are numbered in the service order.
Check(MarsBarNames.Row(0, 1, "实时视频") == "实时视频", "one live service");
Check(MarsBarNames.Row(0, 3, "Live video") == "Live video 1" && MarsBarNames.Row(2, 3, "Live video") == "Live video 3", "several live services");

// The Agent capsule renames only a live planner.
Check(MarsBarNames.IsLive("streaming", "live") && MarsBarNames.IsLive(null, "live") && MarsBarNames.IsLive("streaming", null), "live planner");
Check(!MarsBarNames.IsLive("hosted", "cloud") && !MarsBarNames.IsLive("local", "local") && !MarsBarNames.IsLive(null, null), "other planners");

Console.WriteLine(failures == 0 ? "PASS" : $"{failures} FAILED");
return failures == 0 ? 0 : 1;
