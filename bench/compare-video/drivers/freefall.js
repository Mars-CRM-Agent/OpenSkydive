// Freefall (github.com/walidboulanouar/freefall): its "open the command box" shortcut, â§âSpace,
// shows the box under its menu-bar icon with the "Ask Freefall to do something" field focused;
// the field is verified by accessibility, the prompt typed and checked, then Return, which must
// empty the field (the prompt was taken).
//
// Freefall keeps its own pills and pointer out of screen capture unless "Let the model see
// Freefall" (defaults key seeFreefall) is on; the video needs them, so arm() turns it on (with the
// app quit, then started again) and disarm() puts the user's value back. With it on, Freefall's
// model also sees Freefall's own pills in its frames: a difference from its default, noted per take.
import net from "node:net";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { FREEFALL, appVersion, closeFreefallBox, freefallBox, hotkey } from "./common.js";
import { clearFocusedIn, focusedIn } from "../lib/ax.js";
import { isRunning, launch, quit } from "../lib/mac.js";
import { applescript, cliclick, run, sleep, tryRun, until } from "../lib/sh.js";
import { typeLiteral } from "../lib/typing.js";
import { answerConfirmations } from "../lib/confirm.js";

// The brain listens where Freefall's brainURL points (default 8765). On a Mac where another program
// holds 8765 the URL is moved (Settings > Brain), so the port is read from it, never assumed.
const brainPort = async () => Number((await tryRun("defaults", ["read", FREEFALL, "brainURL"]))?.match(/:(\d+)\//)?.[1]) || 8765;
const brainUp = async () => { const port = await brainPort(); return new Promise((ok) => {
  const s = net.connect(port, "127.0.0.1", () => { s.destroy(); ok(true); });
  s.on("error", () => ok(false));
}); };
const readSee = async () => (await tryRun("defaults", ["read", FREEFALL, "seeFreefall"])) ?? null;

async function restartWith(value) {
  if (await isRunning(FREEFALL)) await quit(FREEFALL);
  if (value === null) await tryRun("defaults", ["delete", FREEFALL, "seeFreefall"]);
  else await run("defaults", ["write", FREEFALL, "seeFreefall", "-bool", value === "1" ? "true" : "false"]);
  await launch(FREEFALL);
}

const isField = (f) => f && /text/i.test(f.role) && /ask freefall/i.test(`${f.placeholder} ${f.description}`);
// Empties the field through accessibility: cliclick's Cmd-A did not select in Freefall's field, and a Cmd-A
// set off a pending text replacement (measured 2026-12-19). Keys only if accessibility left text behind.
const clearField = async () => {
  await clearFocusedIn(FREEFALL);
  if ((await focusedIn(FREEFALL))?.value) await applescript('tell application "System Events"\nkeystroke "a" using command down\nkey code 51\nend tell');
};
// Whether ~/.config/freefall/config.toml turns Freefall's confirmations off (founder decision C, 2026-12-19).
const confirmationsOff = () => { try { return /^\s*confirmations\s*=\s*false\b/m.test(readFileSync(join(homedir(), ".config/freefall/config.toml"), "utf8")); } catch { return false; } };

export default {
  id: "freefall",
  name: "Freefall",
  keep: [FREEFALL],

  async info() {
    const model = await tryRun("defaults", ["read", FREEFALL, "model"]);
    const provider = await tryRun("defaults", ["read", FREEFALL, "provider"]);
    return { version: await appVersion("/Applications/Freefall.app"), model: [provider, model].filter(Boolean).join(" ") || null, note: "seeFreefall on for the recording" };
  },

  async arm() {
    this.see = await readSee();
    if (this.see !== "1") await restartWith("1");
    else if (!(await isRunning(FREEFALL))) await launch(FREEFALL);
    if (!(await until(brainUp, { timeout: 60000, every: 500 }))) throw new Error(`Freefall's brain did not start on port ${await brainPort()}`);
  },

  async start(instruction, { submit = true } = {}) {
    let focus = null;
    for (let i = 0; i < 2 && !isField(focus); i++) {
      if (!(await freefallBox())) await hotkey(49, ["shift", "command"]);
      if (!(await until(freefallBox, { timeout: 4000 }))) continue;
      focus = await until(async () => { const f = await focusedIn(FREEFALL); return isField(f) ? f : null; }, { timeout: 3000 });
    }
    if (!isField(focus)) throw new Error("Freefall's command field is not focused");
    // The ⇧⌘Space that opened the box can leave Shift and Command flagged: the first capitals then
    // came out lower-case ("in textedit", measured 2026-12-19). Release both and let the field settle.
    await cliclick("ku:shift", "ku:cmd");
    await sleep(600);
    // Typed key events sometimes land with the wrong case (seen 2026-12-18: "SMALl", "fActs"); the field
    // is read back and the text typed again, at most three times, before the take gives up.
    let typed = null;
    for (let i = 0; i < 3 && !typed; i++) {
      if (i || focus.value) await clearField();
      await typeLiteral(instruction); // text replacements would expand a shortcut word
      typed = await until(async () => { const f = await focusedIn(FREEFALL); return f?.value === instruction ? f : null; }, { timeout: 3000 });
    }
    if (!typed) throw new Error(`typed text not in Freefall's field: ${(await focusedIn(FREEFALL))?.value?.slice(0, 120)}`);
    if (!submit) {
      await clearField();
      await closeFreefallBox();
      return null;
    }
    // Return through System Events: Freefall's field did not take cliclick's Return (measured
    // 2026-12-17). The field empties when the prompt is accepted.
    const t0 = Date.now();
    await applescript('tell application "System Events" to key code 36');
    if (!(await until(async () => (await focusedIn(FREEFALL))?.value === "" || !(await freefallBox()), { timeout: 3000 }))) {
      throw new Error("Freefall did not take the prompt on Return");
    }
    // A person watching answers Freefall's confirmation pills; each answer is logged in the row. With
    // confirmations off there is no pill to answer, so no watcher polls.
    const off = confirmationsOff();
    this.watcher = off ? null : answerConfirmations(t0);
    this.extra = { confirms: this.watcher?.confirms ?? [], confirm_misses: this.watcher?.misses ?? [], confirm_policy: off
      ? "confirmations off (config.toml): Freefall runs on where it would ask; would_confirm lists those steps"
      : "harness clicks Now on each Freefall confirmation, as a person would" };
    return t0;
  },

  async status() { return null; },

  // Esc twice always stops Freefall.
  async stop() {
    await this.watcher?.stop();
    this.watcher = null;
    await cliclick("kp:esc", "w:150", "kp:esc");
    await sleep(300);
    await closeFreefallBox();
  },

  async disarm() {
    await closeFreefallBox();
    if (this.see !== undefined && this.see !== "1") await restartWith(this.see);
  },
};
