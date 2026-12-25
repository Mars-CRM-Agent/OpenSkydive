// Terminals (SSH clients included) and password managers are never opened or controlled: the built-in agent's
// open_app and activate_app are refused in toPlan, which typed runs and voice-direct runs share (loop.js exec).
import { test } from "node:test";
import assert from "node:assert/strict";
import { toPlan } from "../src/agent/tools.js";
import { neverOpened } from "../src/executor/highrisk.js";
import { isConsole } from "../src/agent/early.js";

const WINDOWS = ["PowerShell", "powershell.exe", "pwsh", "Windows PowerShell", "cmd", "cmd.exe", "命令提示符", "wt.exe", "Windows Terminal",
  "Termius", "termius.exe", "PuTTY", "MobaXterm", "Xshell", "SecureCRT", "Tabby", "WindTerm", "FinalShell", "WezTerm", "Git Bash", "wsl.exe",
  "1Password", "Bitwarden", "KeePass", "KeePassXC", "Dashlane", "LastPass", "Enpass", "NordPass", "Keeper", "RoboForm"];
const MAC = ["Terminal", "终端", "com.apple.terminal", "iTerm", "com.googlecode.iterm2", "Termius", "com.termius-dmg.mac", "Warp", "Ghostty",
  "com.mitchellh.ghostty", "Alacritty", "kitty", "Hyper", "Royal TSX", "Passwords", "Keychain Access", "钥匙串访问", "1Password", "Strongbox", "MacPass"];

test("open_app and activate_app refuse every terminal, SSH client and password manager on both systems", () => {
  for (const app of [...WINDOWS, ...MAC]) {
    for (const tool of ["open_app", "activate_app"]) {
      const p = toPlan(tool, { app });
      assert.match(p.error ?? "", /^refused: .* never opens or controls terminals or password managers/, `${tool} ${app}`);
    }
    assert.ok(isConsole(app), `early never opens ${app}`);
  }
});

test("other apps and browsers still open; quitting a terminal is still allowed", () => {
  for (const app of ["Calculator", "Notepad", "msedge", "Safari", "Microsoft Edge", "WeChat"]) assert.ok(toPlan("open_app", { app }).open, app);
  assert.ok(toPlan("quit_app", { app: "Termius" }).plan, "quit is not control");
  assert.equal(neverOpened("Google Chrome"), null);
});
