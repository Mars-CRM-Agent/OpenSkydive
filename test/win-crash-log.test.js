import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// An error XAML raises in its own native code reaches Application.UnhandledException with no managed stack (the
// #148 crash on Windows logged only "xaml-unhandled" and the COMException text). The app keeps its last first-chance
// exceptions, each with the stack it was thrown on, and writes them beside every unhandled one, so crash.log always
// names the frame that made the failing call.
const src = readFileSync(new URL("../app-win/src/OpenSkydive.Win/Shell/CrashLog.cs", import.meta.url), "utf8");

test("CrashLog records first-chance exceptions with their stack", () => {
  assert.match(src, /AppDomain\.CurrentDomain\.FirstChanceException \+= \(_, e\) => Remember\(e\)/);
  const remember = src.slice(src.indexOf("static void Remember("), src.indexOf("public static void Write("));
  assert.match(remember, /new StackTrace\(/, "each entry carries the stack it was thrown on");
  assert.match(remember, /HResult/, "each entry carries the HRESULT");
  assert.match(remember, /if \(recording\) return;/, "an exception while recording must not recurse");
  assert.match(remember, /recent\.Count > Keep/, "the list is bounded");
});

test("every unhandled path writes the recent throws next to the exception", () => {
  assert.match(src, /app\.UnhandledException \+= \(_, e\) => \{ CrashReport\.Capture\(CrashReport\.WithStack\(e\.Exception, lastThrown\), certain: false\); Write\(\$"xaml-unhandled: \{e\.Message\}", e\.Exception, RecentThrows\(\)\); \}/);
  assert.match(src, /AppDomain\.CurrentDomain\.UnhandledException \+= \(_, e\) => \{ CrashReport\.Capture\(e\.ExceptionObject as Exception, certain: true\); Write\("unhandled", e\.ExceptionObject as Exception, RecentThrows\(\)\); \}/);
  const write = src.slice(src.indexOf("public static void Write("));
  assert.match(write, /string\? more = null/);
  assert.match(write, /line \+= Environment\.NewLine \+ more/);
});
