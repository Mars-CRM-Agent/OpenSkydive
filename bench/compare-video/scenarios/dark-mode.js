// dark-mode: the Mac starts in Light appearance with automatic switching off, so a sunset during
// the take cannot flip it to Dark on its own. Readback: `defaults read -g AppleInterfaceStyle` is
// "Dark". Reset puts back the appearance and the Auto flag saved by the first setup.
import { applescript, clearState, fail, isRunning, loadState, pass, quitIfNew, saveState, sh, until } from "./lib.js";

const SETTINGS = "com.apple.systempreferences";
const hasSettingsWindow = () => applescript(`tell application "System Events" to count windows of (first process whose bundle identifier is "${SETTINGS}")`).then((n) => Number(n) > 0).catch(() => false);

const ID = "dark-mode";
const style = () => sh("defaults", ["read", "-g", "AppleInterfaceStyle"]).catch(() => "");
const auto = () => sh("defaults", ["read", "-g", "AppleInterfaceStyleSwitchesAutomatically"]).then((v) => v === "1").catch(() => false);
const setDark = (on) => applescript(`tell application "System Events" to tell appearance preferences to set dark mode to ${on}`);
const setAuto = (on) => sh("defaults", ["write", "-g", "AppleInterfaceStyleSwitchesAutomatically", "-bool", on ? "true" : "false"]);

export default {
  id: ID,
  apps: [SETTINGS],
  instruction: "Turn on Dark Mode.",
  async setup() {
    // Keep the state from before the first setup; a repeated setup must not save its own Light.
    if (!loadState(ID)) saveState(ID, { dark: (await style()) === "Dark", auto: await auto(), settings: await isRunning(SETTINGS) });
    await setAuto(false);
    await setDark(false);
    // Open Appearance in System Settings so the clip visibly shows Light -> Dark even when a tool switches via defaults/AppleScript.
    const url = "x-apple.systempreferences:com.apple.Appearance-Settings.extension";
    await sh("open", ["-g", url]).catch(() => {});
    if (!(await until(hasSettingsWindow, 6000, 300))) {
      // System Settings already started in the background (the live queue's --app does that) can
      // ignore a background URL open and stay windowless (MBP, 2026-12-26): open the pane in front.
      await sh("open", [url]).catch(() => {});
      await until(hasSettingsWindow, 8000, 300);
    }
  },
  async readback() {
    const s = await style();
    return s === "Dark" ? pass("AppleInterfaceStyle Dark") : fail(`AppleInterfaceStyle ${s || "unset (Light)"}`);
  },
  async reset() {
    const st = loadState(ID) ?? { dark: false, auto: true, settings: true };
    await setAuto(st.auto);
    await setDark(st.dark);
    await quitIfNew(SETTINGS, st.settings);
    clearState(ID);
  },
  async solve() { await setDark(true); },
};
