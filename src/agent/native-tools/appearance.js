// System appearance tool (Dark Mode / Light Mode / Toggle) for macOS and Windows.
import { platform } from "../../platform/index.js";
import { exec, osascript } from "./sh.js";

const APPEARANCE_RE = /深色|浅色|暗黑|深色模式|浅色模式|夜间模式|外观|\b(dark\s*mode|light\s*mode|appearance)\b/i;

export const wantsAppearance = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && APPEARANCE_RE.test(m.content));

export const APPEARANCE_HELP = "Switch the system appearance between Dark Mode and Light Mode directly, without opening System Settings.";
export const APPEARANCE_PROPERTIES = {
  mode: { type: "string", enum: ["dark", "light", "toggle"], description: "Target system appearance: dark, light, or toggle" },
};

export async function runAppearance(args = {}, { os = platform.name, run = exec } = {}) {
  const mode = String(args.mode ?? "").toLowerCase();
  if (!["dark", "light", "toggle"].includes(mode)) return { text: "error: mode must be dark, light, or toggle" };
  if (os === "win32") {
    const script = mode === "toggle"
      ? "$p='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';" +
        "$cur=(Get-ItemProperty -Path $p -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme;" +
        "$v=if($cur -eq 0){1}else{0};" +
        "Set-ItemProperty -Path $p -Name AppsUseLightTheme -Value $v -Type DWord;" +
        "Set-ItemProperty -Path $p -Name SystemUsesLightTheme -Value $v -Type DWord;" +
        "if($v -eq 0){'dark'}else{'light'}"
      : `$p='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';$v=${mode === "dark" ? 0 : 1};` +
        "Set-ItemProperty -Path $p -Name AppsUseLightTheme -Value $v -Type DWord;" +
        "Set-ItemProperty -Path $p -Name SystemUsesLightTheme -Value $v -Type DWord;" +
        `'${mode}'`;
    const actual = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 15000 });
    return { text: `ok: Windows appearance is now ${actual === "dark" ? "Dark Mode" : "Light Mode"}` };
  }
  const expr = mode === "toggle" ? "not dark mode" : (mode === "dark" ? "true" : "false");
  const out = await osascript(
    `tell application "System Events" to tell appearance preferences\n  set dark mode to ${expr}\n  return dark mode as text\nend tell`,
    15000, run,
  );
  const isDark = out.trim().toLowerCase() === "true";
  return { text: `ok: macOS appearance is now ${isDark ? "Dark Mode" : "Light Mode"}` };
}
