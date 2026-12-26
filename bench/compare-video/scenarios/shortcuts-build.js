// shortcuts-build: create a shortcut named "Say Hello" that shows the text Hello. Readback, from the
// Shortcuts database read-only: a live (not deleted) shortcut of that name whose actions include a
// show action (Show Result, Show Alert or Show Notification) and the text "Hello".
// Reset deletes that shortcut and every other shortcut the take created (a model that never renamed
// its new shortcut leaves "Show Content", "Show Content 2", ...), each only after its confirmation
// names it. Shortcuts' AppleScript `delete` hangs (macOS 27), so reset takes focus once: it clicks
// the row, sends Edit > Delete and presses Delete only when the confirmation names that shortcut.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { ENGLISH_INPUT, inputSource } from "../lib/mac.js";
import { applescript, axDump, axPress, clearState, fail, focusTake, isRunning, loadState, pass, quitIfNew, saveState, sh, sleep, until } from "./lib.js";

const ID = "shortcuts-build";
const APP = "com.apple.shortcuts";
// OSD_SHORTCUT_NAME gives a take its own name (the speed-switch bench, "Say Hello 4821"), so a "Say Hello" left
// on the Mac by someone else is never read, renamed or deleted; reset deletes only what the take created.
const NAME = process.env.OSD_SHORTCUT_NAME || "Say Hello";
const DB = join(homedir(), "Library", "Shortcuts", "Shortcuts.sqlite");
const SHOW = /is\.workflow\.actions\.(showresult|alert|notification)/;

// Live shortcuts created after setup (Z_PK above the largest one at setup): {pk, name}.
async function created(after) {
  const out = await sh("sqlite3", ["-readonly", "-separator", "\t", DB, `select Z_PK, ZNAME from ZSHORTCUT where Z_PK > ${Number(after) || 0} and coalesce(ZTOMBSTONED, 0) = 0`]);
  return out ? out.split("\n").map((l) => { const [pk, name] = l.split("\t"); return { pk, name }; }) : [];
}
const maxPk = async () => Number(await sh("sqlite3", ["-readonly", DB, "select coalesce(max(Z_PK), 0) from ZSHORTCUT"])) || 0;
// Names that an older live shortcut also has: never deleted by name (the row clicked could be the older one).
const older = async (name, after) => Number(await sh("sqlite3", ["-readonly", DB, `select count(*) from ZSHORTCUT where ZNAME = '${name.replace(/'/g, "''")}' and Z_PK <= ${Number(after) || 0} and coalesce(ZTOMBSTONED, 0) = 0`])) > 0;

// Live shortcuts named NAME with their action blobs decoded to latin1 text.
async function live() {
  const out = await sh("sqlite3", ["-readonly", "-separator", "\t", DB,
    `select s.Z_PK, hex(a.ZDATA) from ZSHORTCUT s left join ZSHORTCUTACTIONS a on a.Z_PK = s.ZACTIONS where s.ZNAME = '${NAME}' and coalesce(s.ZTOMBSTONED, 0) = 0`]);
  return out ? out.split("\n").map((l) => { const [pk, hex] = l.split("\t"); return { pk, actions: Buffer.from(hex || "", "hex").toString("latin1") }; }) : [];
}

const SE = (body) => applescript(`tell application "System Events" to tell (first process whose bundle identifier is "${APP}")\n${body}\nend tell`);

// Elements of the library window as System Events reads them: "views" gives the toolbar's view
// buttons, "text" the static texts (sidebar items, row names), "sheet" the static texts of its sheet.
// On a second Mac (2026-12-21, the window on an external display) the AX dump's AXChildren walk
// reached neither the toolbar nor the rows, so the reset found no view buttons and no row.
const SE_READ = `function run(argv) {
  const p = Application("System Events").processes.whose({ bundleIdentifier: "${APP}" })[0];
  const w = p.windows[0], out = [];
  const add = (k, v) => { const [x, y] = k.position(), [ww, h] = k.size(); out.push([v, x, y, ww, h].join("|")); };
  if (argv[0] === "views") {
    const walk = (el, d) => {
      let kids = []; try { kids = el.uiElements(); } catch (e) { return; }
      for (const k of kids) {
        let role = ""; try { role = k.role(); } catch (e) {}
        if (role === "AXRadioButton") add(k, k.description() + "|" + k.value());
        if (d < 4) walk(k, d + 1);
      }
    };
    walk(w.toolbars[0], 0);
  } else {
    const root = argv[0] === "sheet" ? w.sheets[0] : w;
    for (const k of root.entireContents()) {
      let role = ""; try { role = k.role(); } catch (e) { continue; }
      if (role === "AXStaticText") { let v = ""; try { v = String(k.value()); } catch (e) {} add(k, v); }
    }
  }
  return out.join("\\n");
}`;
async function seRead(mode) {
  const out = await sh("osascript", ["-l", "JavaScript", "-e", SE_READ, mode]).catch(() => "");
  return out.split("\n").filter(Boolean).map((l) => {
    const f = l.split("|"), [x, y, w, h] = f.slice(-4).map(Number);
    return mode === "views" ? { role: "AXRadioButton", desc: f[0], value: f[1], pos: [x, y], size: [w, h] } : { role: "AXStaticText", value: f.slice(0, -4).join("|"), pos: [x, y], size: [w, h] };
  });
}
const toolbarViews = async () => (await seRead("views")).filter((e) => /^(icon|list) view$/.test(e.desc));
const textAt = async (value) => (await axDump(APP, 4000, 60000)).find((e) => e.role === "AXStaticText" && e.value === value && e.pos && e.size)
  ?? (await seRead("text")).find((e) => e.value === value);

export async function deleteOne(name = NAME) {
  // Close an editor window or a "Hello" result panel the take left, without focus.
  await SE(`repeat with w in (every window whose name is "${name}")
      click (first button of w whose subrole is "AXCloseButton")
    end repeat`).catch(() => {});
  await applescript(`tell application "System Events" to tell (first process whose name is "ShortcutsViewService")
      repeat with w in windows
        click button 2 of group 1 of w
      end repeat
    end tell`).catch(() => {});
  await focusTake(APP, async () => {
    // macOS 27: a click on a tile in the icon view runs the shortcut instead of selecting it, and
    // Shortcuts Events' delete hangs. The list view selects a row on a click on its name, and Edit >
    // Delete then asks for confirmation. Open the library window, switch to the list view for the
    // delete and switch back after.
    await SE(`click menu item "All Shortcuts" of menu "Window" of menu bar 1`).catch(() => {});
    // The window keeps its last sidebar selection (a folder, Share Sheet), whose list may not hold
    // the shortcut: select All Shortcuts in the sidebar first.
    const all = await textAt("All Shortcuts");
    if (all) { await sh("cliclick", [`c:${Math.round(all.pos[0] + all.size[0] / 2)},${Math.round(all.pos[1] + all.size[1] / 2)}`]); await sleep(700); }
    // A whole-library walk is about 1,700 elements and takes ~30 s; the view buttons come last.
    const views = async () => {
      const found = (await axDump(APP, 4000, 60000)).filter((e) => e.role === "AXRadioButton" && /^(icon|list) view$/.test(e.desc ?? "") && e.pos);
      return found.length ? found : toolbarViews();
    };
    const press = (e) => sh("cliclick", [`c:${Math.round(e.pos[0] + e.size[0] / 2)},${Math.round(e.pos[1] + e.size[1] / 2)}`]);
    const shown = await views();
    const wasIcon = shown.find((e) => e.desc === "icon view" && String(e.value) === "1");
    const list = shown.find((e) => e.desc === "list view");
    if (list && String(list.value) !== "1") { await press(list); await sleep(700); }
    // Only rows on screen are in the AX tree, so filter the list to the name first. Typed with ABC
    // (a pinyin input method ate the space; an AX value write does not filter); Tab then moves the
    // focus to the list, so Edit > Delete acts on the selected row and not on the search text.
    const search = async (text) => {
      await SE(`click menu item "Search" of menu "Edit" of menu bar 1`).catch(() => {});
      await sleep(300);
      const was = await inputSource(ENGLISH_INPUT).catch(() => "");
      try {
        await applescript(`tell application "System Events" to keystroke "a" using command down`);
        await applescript(text ? `tell application "System Events" to keystroke ${JSON.stringify(text)}` : `tell application "System Events" to key code 51`);
        await sleep(900);
        await applescript(`tell application "System Events" to key code 48`);
        await sleep(300);
      } finally { if (was && was !== ENGLISH_INPUT) await inputSource(was).catch(() => {}); }
    };
    await search(name);
    // The name label of the row; the row's Play button sits left of it, so click the label itself.
    const label = await until(() => textAt(name), 8000, 300);
    if (!label) { await search(""); throw new Error(`no "${name}" row in the Shortcuts library list`); }
    const sheets = () => SE(`count sheets of window "All Shortcuts"`).then(Number).catch(() => 0);
    const canDelete = () => SE(`get enabled of menu item "Delete" of menu "Edit" of menu bar 1`).then((v) => v === "true").catch(() => false);
    for (let i = 0; i < 2 && !(await sheets()); i++) {
      await press(label);
      await until(canDelete, 2000, 200);
      await SE(`click menu item "Delete" of menu "Edit" of menu bar 1`).catch(() => {});
      await until(sheets, 3000, 250);
    }
    if (!(await sheets())) throw new Error("no delete confirmation appeared");
    // The confirmation's text, read from the AX elements inside the sheet only (the tile's own
    // label also holds the name).
    const els = await axDump(APP, 4000, 60000);
    const at = els.findIndex((e) => e.role === "AXSheet");
    const inside = [];
    for (let j = at + 1; at >= 0 && j < els.length && els[j].d > els[at].d; j++) inside.push(els[j].value, els[j].title, els[j].desc);
    const sheet = (inside.some(Boolean) ? inside : (await seRead("sheet")).map((e) => e.value)).filter(Boolean).join(" ");
    const named = sheet.includes(name);
    await SE(`click button "${named ? "Delete" : "Cancel"}" of sheet 1 of window "All Shortcuts"`);
    await sleep(500);
    await search("");
    if (wasIcon) { await sleep(500); const icon = (await views()).find((e) => e.desc === "icon view"); if (icon) await press(icon); }
    if (!named) throw new Error(`confirmation did not name "${name}" (${sheet.slice(0, 120)}); cancelled`);
  });
}

export default {
  id: ID,
  apps: [APP],
  instruction: `Create a shortcut named '${NAME}' that shows the text Hello.`,
  async setup() {
    saveState(ID, { running: await isRunning(APP), maxPk: await maxPk() });
    // Every tool starts on the library window. Shortcuts started in the background (the live queue's
    // --app) has none, and a background open does not make one (MBP, 2026-12-26): open it in front then.
    const hasWindow = () => SE("count windows").then((n) => Number(n) > 0).catch(() => false);
    await sh("open", ["-g", "-b", APP]).catch(() => {});
    if (!(await until(hasWindow, 4000, 300))) {
      await sh("open", ["-b", APP]).catch(() => {});
      await until(hasWindow, 8000, 300);
    }
  },
  async readback() {
    const list = await live();
    if (!list.length) return fail(`no shortcut named "${NAME}"`);
    const good = list.find((s) => SHOW.test(s.actions) && s.actions.includes("Hello"));
    if (good) return pass(`"${NAME}" shows Hello (${good.actions.match(SHOW)[0]})`);
    return fail(`"${NAME}" exists but has no show action with Hello`);
  },
  async reset() {
    for (let i = 0; i < 3 && (await live()).length; i++) {
      await deleteOne();
      await until(async () => (await live()).length === 0 || null, 5000, 300);
    }
    if ((await live()).length) throw new Error(`"${NAME}" still exists after reset`);
    const after = loadState(ID)?.maxPk;
    if (after != null) {
      for (const c of await created(after)) {
        if (!c.name || (await older(c.name, after))) continue; // left for a person: another shortcut has that name
        await deleteOne(c.name).catch(() => {});
      }
      const left = (await created(after)).map((c) => c.name);
      if (left.length) throw new Error(`shortcuts the take created are still there: ${left.join(", ")}`);
    }
    await quitIfNew(APP, loadState(ID)?.running ?? true);
    clearState(ID);
  },
  // Reference solution: build the shortcut file, sign it, import it and press "Add Shortcut" by AX.
  async solve() {
    const dir = mkdtempSync(join(tmpdir(), "osd-shortcut-"));
    try {
      const plist = { WFWorkflowActions: [{ WFWorkflowActionIdentifier: "is.workflow.actions.showresult", WFWorkflowActionParameters: { Text: "Hello" } }],
        WFWorkflowClientVersion: "2607", WFWorkflowMinimumClientVersion: 900, WFWorkflowMinimumClientVersionString: "900",
        WFWorkflowIcon: { WFWorkflowIconStartColor: 4282601983, WFWorkflowIconGlyphNumber: 59511 }, WFWorkflowImportQuestions: [],
        WFWorkflowInputContentItemClasses: [], WFWorkflowTypes: [], WFWorkflowOutputContentItemClasses: [] };
      writeFileSync(join(dir, "raw.json"), JSON.stringify(plist));
      await sh("plutil", ["-convert", "binary1", "-o", join(dir, "unsigned.shortcut"), join(dir, "raw.json")]);
      const signed = join(dir, `${NAME}.shortcut`);
      await sh("shortcuts", ["sign", "--mode", "anyone", "--input", join(dir, "unsigned.shortcut"), "--output", signed], { timeoutMs: 90000 });
      await sh("open", ["-g", signed]);
      const added = await until(() => axPress(APP, "Add Shortcut"), 15000, 500);
      if (!added) throw new Error("no Add Shortcut button appeared");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  },
};
