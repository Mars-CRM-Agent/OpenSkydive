import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The apps write crash reports themselves (src/telemetry/crashes.js sends them). These checks keep what they write
// inside the allowlist and keep the crash trigger out of release builds.
const mac = readFileSync(new URL("../app/Sources/OpenSkydive/CrashReports.swift", import.meta.url), "utf8");
const macMain = readFileSync(new URL("../app/Sources/OpenSkydive/main.swift", import.meta.url), "utf8");
const win = readFileSync(new URL("../app-win/src/OpenSkydive.Win/Shell/CrashReport.cs", import.meta.url), "utf8");
const winApp = readFileSync(new URL("../app-win/src/OpenSkydive.Win/App.xaml.cs", import.meta.url), "utf8");
const winTest = readFileSync(new URL("../app-win/src/OpenSkydive.Win/Shell/CrashTest.cs", import.meta.url), "utf8");
const winLog = readFileSync(new URL("../app-win/src/OpenSkydive.Win/Shell/CrashLog.cs", import.meta.url), "utf8");

const code = (s) => s.split("\n").map((l) => l.replace(/\s*\/\/.*$/, "")).join("\n"); // comments dropped

test("macOS crash reports: MetricKit names only, written only behind the service's marker", () => {
  assert.match(mac, /fileExists\(atPath: marker\.path\)/);
  for (const banned of ["composedMessage", "virtualMemoryRegionInfo", "terminationReason", "formatString", "reason\\.arguments"]) {
    assert.doesNotMatch(code(mac), new RegExp(banned), `${banned} is never read`);
  }
  assert.match(mac, /exceptionName/);
});

test("Windows crash reports: no exception message, once per process, behind the marker", () => {
  assert.doesNotMatch(code(win), /\.Message\b|StackTrace\.ToString|crash\.log|RecentThrows|ex\.ToString/);
  assert.match(win, /File\.Exists\(Path\.Combine\(Dir, "enabled"\)\)/);
  assert.match(win, /Interlocked\.Exchange\(ref written, 1\) == 1/);
});

test("the crash trigger exists in debug builds only", () => {
  const macTrigger = mac.slice(mac.indexOf("#if DEBUG\nextension CrashReports"));
  assert.match(macTrigger, /--crash-test[\s\S]*#endif\s*$/);
  assert.match(macMain, /#if DEBUG\n\s*CrashReports\.crashTestIfAsked\(\)\n\s*#endif/);
  assert.match(winApp, /#if DEBUG\n\s*CrashTest\.StartIfAsked\([^\n]*\n#endif/);
  assert.equal((code(winApp).match(/CrashTest\./g) ?? []).length, 1);
  assert.match(winTest, /^#if DEBUG\n/);
  assert.match(winTest, /#endif\s*$/);
  assert.equal((winTest.match(/#if|#endif/g) ?? []).length, 2);
});

test("Windows: a stackless XAML exception is swapped for its original only inside UnhandledException", () => {
  // FirstChanceException also sees handled exceptions: it only remembers, it never writes a report.
  const first = winLog.slice(winLog.indexOf("static void Remember"), winLog.indexOf("static void Remember") + 400);
  assert.doesNotMatch(first, /CrashReport\./);
  assert.match(winLog, /app\.UnhandledException \+= \(_, e\) => \{ CrashReport\.Capture\(CrashReport\.WithStack\(e\.Exception, lastThrown\), certain: false\)/);
  assert.match(win, /lastThrown\.HResult == reported\.HResult/);
});
