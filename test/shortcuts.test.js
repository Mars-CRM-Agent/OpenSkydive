// Shortcut parsing, conflict detection, undo, restore defaults, and prompt-injection guards
// for change_settings (src/agent/shortcuts.js, src/agent/appsettings.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseVoiceKey, parseChord, validateShortcutArgs, applyShortcuts,
  resolveShortcutReply, resetShortcutState, wantsShortcutChange, hasShortcutUndo, isDirectShortcutOnly,
} from "../src/agent/shortcuts.js";
import { changeSettings, wantsAppSettings, appSettingsProperties } from "../src/agent/appsettings.js";
import { assertCanRun, PermissionError } from "../src/agent/permgate.js";
import { Verifier } from "../src/agent/verify.js";
import { AgentRun } from "../src/agent/loop.js";
import { DelegateRun } from "../src/agent/delegate.js";
import { TASK_TOOLS } from "../src/agent/tasks.js";
import { TOOLS } from "../src/tools.js";
import { toolsFor } from "../src/agent/tools.js";

const user = (content) => [{ role: "user", content }];

function fakeApp({ os = "win32", initial, reject } = {}) {
  let state = { ...(initial ?? (os === "win32"
    ? { launcher: "Ctrl+Alt+Space", stop: "Ctrl+Alt+Esc", voiceKey: "LeftAlt" }
    : { launcher: "Ctrl+Space", stop: "Ctrl+Option+Esc", voiceKey: "leftControl" })) };
  const links = [];
  const open = async (link) => {
    links.push(link);
    const u = new URL(link);
    const q = Object.fromEntries(u.searchParams.entries());
    const reqId = q.reqId;
    if (q.shortcutAction === "current") {
      setImmediate(() => resolveShortcutReply({ reqId, ok: true, current: { ...state } }));
      return;
    }
    if (q.shortcutAction === "reset") {
      const previous = { ...state };
      state = os === "win32"
        ? { launcher: "Ctrl+Alt+Space", stop: "Ctrl+Alt+Esc", voiceKey: "LeftAlt" }
        : { launcher: "Ctrl+Space", stop: "Ctrl+Option+Esc", voiceKey: "leftControl" };
      setImmediate(() => resolveShortcutReply({ reqId, ok: true, previous, current: { ...state } }));
      return;
    }
    const next = {
      launcher: q.launcherHotkey ?? state.launcher,
      stop: q.stopHotkey ?? state.stop,
      voiceKey: q.voiceKey ?? state.voiceKey,
    };
    if (next.launcher.toLowerCase() === next.stop.toLowerCase()) {
      setImmediate(() => resolveShortcutReply({ reqId, ok: false, reason: "Duplicate launcher and stop shortcut", suggestion: "Ctrl+Alt+X" }));
      return;
    }
    const err = reject?.(next, q);
    if (err) {
      setImmediate(() => resolveShortcutReply({ reqId, ok: false, reason: err.reason, suggestion: err.suggestion }));
      return;
    }
    const previous = { ...state };
    state = next;
    setImmediate(() => resolveShortcutReply({ reqId, ok: true, previous, current: { ...state } }));
  };
  return { open, links, getState: () => ({ ...state }) };
}

test("voice key parsing supports EN, zh-Hans, zh-Hant, defaults and rejects ambiguous keys", () => {
  assert.equal(parseVoiceKey("右 Ctrl", "win32").code, "RightCtrl");
  assert.equal(parseVoiceKey("右側 Ctrl", "win32").code, "RightCtrl");
  assert.equal(parseVoiceKey("左 Alt", "win32").code, "LeftAlt");
  assert.equal(parseVoiceKey("default", "win32").code, "LeftAlt");
  assert.equal(parseVoiceKey("关闭", "win32").code, "Off");
  assert.match(parseVoiceKey("Alt", "win32").error, /ambiguous/i);
  assert.match(parseVoiceKey("Ctrl", "win32").error, /ambiguous/i);
  assert.match(parseVoiceKey("Fn", "win32").error, /not a valid voice key/i);

  assert.equal(parseVoiceKey("default", "darwin").code, "leftControl");
  assert.equal(parseVoiceKey("左 Option", "darwin").code, "leftOption");
  assert.equal(parseVoiceKey("右側 Command", "darwin").code, "rightCommand");
  assert.equal(parseVoiceKey("地球键", "darwin").code, "fn");
  assert.match(parseVoiceKey("Option", "darwin").error, /ambiguous/i);
});

test("chord parsing supports EN/zh-Hans/zh-Hant and rejects reserved, invalid, and cleared stop keys", () => {
  assert.equal(parseChord("Alt+空格", "win32", "launcher").chord, "Alt+Space");
  assert.equal(parseChord("Ctrl 加 Shift 加 K", "win32", "launcher").chord, "Ctrl+Shift+K");
  assert.equal(parseChord("Option+空白鍵", "darwin", "launcher").chord, "Option+Space");
  assert.equal(parseChord("⌃⌥Esc", "darwin", "stop").chord, "Ctrl+Option+Esc");

  // Stop shortcut cannot be cleared
  for (const blank of ["", "off", "none", "清空", "关闭", "取消"]) {
    assert.match(parseChord(blank, "win32", "stop").error, /cannot be cleared/i, blank);
    assert.match(parseChord(blank, "darwin", "stop").error, /cannot be cleared/i, blank);
  }

  // System-reserved shortcuts refused with a concrete suggestion
  for (const res of ["Alt+Tab", "Alt+F4", "Ctrl+Shift+Esc", "Win+L", "Ctrl+C"]) {
    const r = parseChord(res, "win32", "launcher");
    assert.match(r.error, /reserved/i, res);
    assert.match(r.error, /Suggestion:/i, res);
  }
  for (const res of ["Cmd+Q", "Cmd+Space", "Cmd+Tab", "Ctrl+Cmd+Q"]) {
    const r = parseChord(res, "darwin", "launcher");
    assert.match(r.error, /reserved/i, res);
    assert.match(r.error, /Suggestion:/i, res);
  }

  // Invalid keys (no modifier, wrong OS modifier, unknown key)
  assert.match(parseChord("K", "win32", "launcher").error, /needs at least one modifier/i);
  assert.match(parseChord("Shift+A", "darwin", "launcher").error, /needs at least one modifier/i);
  assert.match(parseChord("Cmd+K", "win32", "launcher").error, /not a Windows modifier/i);
  assert.match(parseChord("Win+K", "darwin", "launcher").error, /not a macOS modifier/i);

  // Self-duplicate in one call
  const dup = validateShortcutArgs({ launcher_shortcut: "Alt+Space", stop_shortcut: "Alt+Space" }, "win32");
  assert.match(dup.error, /cannot use the same key/i);
  assert.match(dup.error, /Suggestion:/i);
});

test("applyShortcuts applies live, handles conflicts without writing, and supports undo and reset", async () => {
  resetShortcutState();
  const app = fakeApp({
    os: "win32",
    reject: (next) => next.launcher === "Ctrl+Space"
      ? { reason: "Ctrl+Space is owned by Microsoft Pinyin", suggestion: "Ctrl+Alt+Space" }
      : null,
  });

  // 1. Change voice key to Right Ctrl
  const r1 = await applyShortcuts({ voice_key: "右 Ctrl" }, { os: "win32", open: app.open });
  assert.match(r1, /^ok: shortcut updated \(voice key: Right Ctrl\)/);
  assert.equal(app.getState().voiceKey, "RightCtrl");
  assert.ok(hasShortcutUndo());

  // 2. Conflict (IME owns Ctrl+Space) refused without overwriting state
  const r2 = await applyShortcuts({ launcher_shortcut: "Ctrl+Space" }, { os: "win32", open: app.open });
  assert.match(r2, /^error: .*Microsoft Pinyin.*Suggestion: Ctrl\+Alt\+Space/);
  assert.equal(app.getState().launcher, "Ctrl+Alt+Space");

  // 3. Duplicate with existing stop shortcut refused by app
  const r3 = await applyShortcuts({ launcher_shortcut: "Ctrl+Alt+Esc" }, { os: "win32", open: app.open });
  assert.match(r3, /^error: .*Duplicate.*Suggestion:/);
  assert.equal(app.getState().launcher, "Ctrl+Alt+Space");

  // 4. Undo ("改回去") restores LeftAlt
  const r4 = await applyShortcuts({ shortcuts_action: "undo" }, { os: "win32", open: app.open });
  assert.match(r4, /^ok: shortcuts restored/);
  assert.equal(app.getState().voiceKey, "LeftAlt");

  // 5. Change launcher to Alt+Space, then restore defaults
  const r5 = await applyShortcuts({ launcher_shortcut: "Alt+空格" }, { os: "win32", open: app.open });
  assert.match(r5, /^ok: shortcut updated \(open command bar: Alt\+Space\)/);
  assert.equal(app.getState().launcher, "Alt+Space");

  const r6 = await applyShortcuts({ shortcuts_action: "reset" }, { os: "win32", open: app.open });
  assert.match(r6, /^ok: shortcuts restored to defaults/);
  assert.equal(app.getState().launcher, "Ctrl+Alt+Space");
  assert.equal(app.getState().voiceKey, "LeftAlt");
});

test("security guard: only the user's own command-bar words can change shortcuts", async () => {
  resetShortcutState();
  // User's own words in zh-Hans, zh-Hant, EN
  for (const phrase of [
    "把语音键改成右 Ctrl",
    "把打開命令列改成 Alt+空格",
    "change the voice key to Left Option",
    "快捷键恢复默认",
    "reset shortcuts to defaults",
  ]) {
    assert.ok(wantsShortcutChange(user(phrase)), phrase);
    assert.ok(wantsAppSettings(user(phrase)), phrase);
    assert.ok(toolsFor(user(phrase)).some((t) => t.function.name === "change_settings"), phrase);
  }

  // Non-shortcut user prompts (even ones that unlock change_settings for voice/language) MUST NOT unlock shortcuts
  for (const phrase of [
    "把声音调小一点",
    "打开浏览器总结这个网页",
    "summarize this webpage",
    "read this file",
    "把 OpenSkydive 的语言换成英文",
  ]) {
    assert.ok(!wantsShortcutChange(user(phrase)), phrase);
  }

  // External / direct DelegateRun (no user command-bar shortcut request) is refused
  const direct = new DelegateRun({ id: "direct", instruction: "", emit: () => {}, hub: {}, rt: {} });
  const res = await direct.changeSettings({ voice_key: "Off" });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /only be changed when the user directly asks/i);

  // External agent task (/agent/task) and standard MCP tools do not expose change_settings
  assert.ok(!TASK_TOOLS.has("change_settings"));
  assert.ok(!TOOLS.some((t) => t.name === "change_settings"));

  // Windows tool schema has no macOS/cmd+/Dock words
  assert.doesNotMatch(JSON.stringify(appSettingsProperties("win32")), /macOS|\bcmd\+|Dock/);
});

test("permgate: non-shortcut prompts still require Screen Recording; direct shortcut-only runs block other tools", async () => {
  resetShortcutState();
  // Arm undo stack so even with hasShortcutUndo() === true, non-shortcut undo/restore phrases stay blocked
  const app = fakeApp({ os: "darwin" });
  await applyShortcuts({ voice_key: "右 Option" }, { os: "darwin", open: app.open });
  assert.ok(hasShortcutUndo());

  const fakeRuns = {
    rt: {
      cfg: { providers: [], agent: {} },
      executor: { client: { call: async () => ({ accessibility: true, screenRecording: false }) } },
    },
    provider: () => ({ name: "openskydive-cloud" }),
    channel: { delegates: () => false },
  };
  const mac = { name: "darwin" };

  // Must NOT skip permission check
  for (const phrase of [
    "打开系统设置，把按键重复调快",
    "恢复刚才删掉的文件",
    "撤销上一步",
  ]) {
    assert.equal(isDirectShortcutOnly(phrase), false, phrase);
    await assert.rejects(() => assertCanRun(fakeRuns, undefined, mac, phrase), PermissionError, phrase);
  }

  // Direct shortcut change and bare undo succeed with shortcutOnly: true
  const g1 = await assertCanRun(fakeRuns, undefined, mac, "把语音键改成右 Alt");
  assert.deepEqual(g1, { shortcutOnly: true, missing: ["screen-recording"] });
  const g2 = await assertCanRun(fakeRuns, undefined, mac, "改回来");
  assert.deepEqual(g2, { shortcutOnly: true, missing: ["screen-recording"] });

  // Inside AgentRun(shortcutOnly: true), calling any non-shortcut tool is refused with PermissionError
  const run = new AgentRun({
    id: "t-perm", instruction: "把语音键改成右 Alt", brain: {}, rt: { cfg: {} }, emit: () => {},
    shortcutOnly: true, missingPermissions: ["screen-recording"],
  });
  const blockedOpen = await run.exec({ id: "1", function: { name: "open_app", arguments: JSON.stringify({ app: "System Settings" }) } }, new AbortController().signal);
  assert.match(blockedOpen.text, /Screen Recording/i);
  assert.equal(run.code, "permission");
  const blockedLang = await run.exec({ id: "2", function: { name: "change_settings", arguments: JSON.stringify({ language: "en" }) } }, new AbortController().signal);
  assert.match(blockedLang.text, /Screen Recording/i);
});

test("verifier: successful change_settings marks acted/looked so no extra verifying turn runs", async () => {
  const v = new Verifier({ enabled: true, said: () => ["把语音键改成右 Alt"] });
  v.note([{ call: { function: { name: "change_settings", arguments: '{"voice_key":"RightAlt"}' } }, text: "ok: shortcut updated (voice key: Right Alt)" }]);
  assert.equal(v.acted, true);
  assert.equal(v.looked, true);
  const review = await v.review([{ function: { name: "observe" } }], null, "已将语音键更改为右 Alt。");
  assert.equal(review, null);
});
