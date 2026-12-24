using OpenSkydive.CommandBar;

// The live video words of a bar a paired app (Mars) opened: no vendor name anywhere (founder 2026-12-24).
var failures = 0;
void Check(bool cond, string msg) { if (!cond) { failures++; Console.WriteLine($"FAIL: {msg}"); } else Console.WriteLine($"ok: {msg}"); }

// The two Gemini Live errors of src/voice/live.js, and a bare Gemini/Google, read the localized word.
Check(MarsBarNames.Scrub("Gemini Live: no answer to setup", "实时视频") == "实时视频: no answer to setup", "setup timeout names no vendor");
Check(MarsBarNames.Scrub("Gemini Live: closed during setup (is the key valid?)", "Live video") == "Live video: closed during setup (is the key valid?)", "setup close names no vendor");
Check(MarsBarNames.Scrub("Google refused the GEMINI key", "Live video") == "Live video refused the Live video key", "bare Google and Gemini, any case");
Check(MarsBarNames.Scrub("Calculator · open app", "Live video") == "Calculator · open app", "other text is unchanged");
Check(MarsBarNames.Scrub("Geminis and googleplex", "Live video") == "Geminis and googleplex", "whole words only");

// Agent menu rows: one live service reads the word alone, several are numbered in the service order.
Check(MarsBarNames.Row(0, 1, "实时视频") == "实时视频", "one live service");
Check(MarsBarNames.Row(0, 3, "Live video") == "Live video 1" && MarsBarNames.Row(2, 3, "Live video") == "Live video 3", "several live services");

// The Agent capsule renames only a live planner.
Check(MarsBarNames.IsLive("streaming", "live") && MarsBarNames.IsLive(null, "live") && MarsBarNames.IsLive("streaming", null), "live planner");
Check(!MarsBarNames.IsLive("hosted", "cloud") && !MarsBarNames.IsLive("local", "local") && !MarsBarNames.IsLive(null, null), "other planners");

Console.WriteLine(failures == 0 ? "PASS" : $"{failures} FAILED");
return failures == 0 ? 0 : 1;
