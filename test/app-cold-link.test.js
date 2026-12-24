import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A link that launches the macOS app (openskydive://bar while it is not running) reaches
// application(_:open:) before applicationDidFinishLaunching; v0.1.47 crashed there unwrapping the
// command bar (EXC_BREAKPOINT). Links now wait in LinkInbox until launch is done.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const mac = (f) => read(`app/Sources/OpenSkydive/${f}`);
const between = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

test("every openskydive link goes through the inbox, and launch empties it last", () => {
  const delegate = mac("AppDelegate.swift");
  const links = mac("AppDelegate+Links.swift");
  const open = between(links, "func application(_ application: NSApplication, open urls: [URL])", "\n    }\n");
  assert.match(open, /^\s*func [^\n]*\n\s*handleLinks\(links\.receive\(urls\)\)\s*$/, "the link handler only goes through the inbox");
  assert.doesNotMatch(delegate, /open urls: \[URL\]/, "a single handler for links");
  const launch = between(delegate, "func applicationDidFinishLaunching", "\n    }\n");
  assert.match(launch, /hud = HUDController\(/);
  assert.ok(launch.indexOf("hud = HUDController(") < launch.indexOf("links.open()"), "held links run after the bar exists");
  assert.match(launch, /handleLinks\(links\.open\(\)\)\s*$/, "held links are the last step of launch");
  const routes = between(links, "func handleLinks", "\n    }\n}");
  for (const r of ["settings", "permissions", "onboarding", "support", "plans", "whats-new", "bar", "scale", "set"]) {
    assert.match(routes, new RegExp(`case "${r}"`), `route ${r}`);
  }
});

test("LinkInbox holds links until launch is done, then passes them through in order",
  { skip: process.platform !== "darwin" || spawnSync("xcrun", ["--find", "swiftc"]).status !== 0 }, () => {
    const dir = mkdtempSync(join(tmpdir(), "osd-linkinbox-"));
    try {
      const main = join(dir, "main.swift");
      writeFileSync(main, `import Foundation
var inbox = LinkInbox()
let u = { (s: String) in URL(string: "openskydive://" + s)! }
precondition(inbox.receive([u("bar")]).isEmpty, "a link before launch waits")
precondition(inbox.receive([u("settings"), u("scale?step=1")]).isEmpty)
precondition(!inbox.ready)
let held = inbox.open()
precondition(held.map(\\.absoluteString) == ["openskydive://bar", "openskydive://settings", "openskydive://scale?step=1"], "held in order: \\(held)")
precondition(inbox.ready)
precondition(inbox.open().isEmpty, "held links are handed over once")
precondition(inbox.receive([u("set?language=en")]).map(\\.absoluteString) == ["openskydive://set?language=en"], "after launch links pass through")
print("ok")
`);
      const bin = join(dir, "inbox");
      const build = spawnSync("xcrun", ["swiftc", "-o", bin, new URL("../app/Sources/OpenSkydive/LinkInbox.swift", import.meta.url).pathname, main], { encoding: "utf8" });
      assert.equal(build.status, 0, build.stderr);
      const run = spawnSync(bin, { encoding: "utf8" });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.stdout.trim(), "ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("Windows handles a launch link only after the command bar exists", () => {
  const shell = read("app-win/src/OpenSkydive.Win/Shell/ShellApp.cs");
  const launch = between(shell, "public void Launch(string[] args)", "\n    }\n");
  // Launch runs on the UI thread, so a link forwarded by a second instance (TryEnqueue) runs after it.
  assert.match(launch, /StartListening\(forwarded => _dispatcher\.TryEnqueue\(\(\) => HandleActivation\(forwarded\)\)\)/);
  assert.ok(launch.indexOf("_ = CommandBar;") < launch.indexOf("HandleActivation(args, isStartup: true)"), "the bar exists before the launch link");
  // The command bar is created on first use, so no route can reach a missing one.
  assert.match(shell, /if \(_commandBar == null\)\s*\{\s*_commandBar = new OpenSkydive\.CommandBar\.CommandBarHost\(/);
});
