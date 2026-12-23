// Shortcut parsing, conflict checking, undo stack, and request-response app handoff for
// change_settings (src/agent/appsettings.js). Supports Simplified Chinese, Traditional Chinese,
// and English key names on both macOS and Windows.
import { randomUUID } from "node:crypto";
import { platform } from "../platform/index.js";

export const SHORTCUT_ARGS = ["launcher_shortcut", "stop_shortcut", "voice_key", "shortcuts_action"];
export const hasShortcutArgs = (a) => !!a && SHORTCUT_ARGS.some((k) => a[k] !== undefined && a[k] !== null);

const DEFAULTS = {
  win32: { launcher: "Ctrl+Alt+Space", stop: "Ctrl+Alt+Esc", voiceKey: "LeftAlt" },
  darwin: { launcher: "Ctrl+Space", stop: "Ctrl+Option+Esc", voiceKey: "leftControl" },
};

const VOICE_KEYS = {
  win32: {
    LeftAlt: { label: "Left Alt", aliases: ["leftalt", "left alt", "lalt", "左alt", "左 alt", "左侧alt", "左側alt", "左边alt", "左邊alt"] },
    LeftCtrl: { label: "Left Ctrl", aliases: ["leftctrl", "left ctrl", "left control", "lctrl", "左ctrl", "左 ctrl", "左control", "左侧ctrl", "左側ctrl", "左边ctrl", "左邊ctrl"] },
    RightCtrl: { label: "Right Ctrl", aliases: ["rightctrl", "right ctrl", "right control", "rctrl", "右ctrl", "右 ctrl", "右control", "右侧ctrl", "右側ctrl", "右边ctrl", "右邊ctrl"] },
    RightAlt: { label: "Right Alt", aliases: ["rightalt", "right alt", "ralt", "altgr", "右alt", "右 alt", "右侧alt", "右側alt", "右边alt", "右邊alt"] },
    Off: { label: "Off", aliases: ["off", "none", "disable", "disabled", "关闭", "關閉", "禁用", "停用", "取消", "无", "無"] },
  },
  darwin: {
    leftControl: { label: "Left Control", aliases: ["leftcontrol", "left ctrl", "left control", "lctrl", "left ⌃", "左ctrl", "左 control", "左control", "左侧ctrl", "左側ctrl", "左侧control", "左側control"] },
    fn: { label: "Fn (🌐)", aliases: ["fn", "globe", "🌐", "地球", "地球键", "地球鍵", "功能键", "功能鍵"] },
    leftOption: { label: "Left Option", aliases: ["leftoption", "left option", "left alt", "left ⌥", "左option", "左 option", "左alt", "左侧option", "左側option", "左侧alt", "左側alt"] },
    rightOption: { label: "Right Option", aliases: ["rightoption", "right option", "right alt", "right ⌥", "右option", "右 option", "右alt", "右侧option", "右側option", "右侧alt", "右側alt"] },
    rightCommand: { label: "Right Command", aliases: ["rightcommand", "right command", "right cmd", "right ⌘", "右command", "右cmd", "右侧command", "右側command", "右侧cmd", "右側cmd"] },
    off: { label: "Off", aliases: ["off", "none", "disable", "disabled", "关闭", "關閉", "禁用", "停用", "取消", "无", "無"] },
  },
};

const AMBIGUOUS_VOICE = {
  win32: {
    alt: "ask whether the user means Left Alt or Right Alt",
    ctrl: "ask whether the user means Left Ctrl or Right Ctrl",
    control: "ask whether the user means Left Ctrl or Right Ctrl",
  },
  darwin: {
    option: "ask whether the user means Left Option or Right Option",
    alt: "ask whether the user means Left Option or Right Option",
    ctrl: "ask whether the user means Left Control (the only Control voice key on this Mac)",
    control: "ask whether the user means Left Control (the only Control voice key on this Mac)",
    cmd: "ask whether the user means Right Command (the only Command voice key on this Mac)",
    command: "ask whether the user means Right Command (the only Command voice key on this Mac)",
  },
};

const RESERVED = {
  win32: {
    "Alt+Tab": "Windows window switcher",
    "Alt+Shift+Tab": "Windows window switcher",
    "Alt+F4": "closes the active window",
    "Ctrl+Alt+Delete": "Windows security screen",
    "Ctrl+Shift+Esc": "Windows Task Manager",
    "Win+L": "locks Windows",
    "Win+D": "shows the desktop",
    "Win+E": "opens File Explorer",
    "Win+R": "opens Run dialog",
    "Win+Tab": "Windows Task View",
    "Win+V": "Windows clipboard history",
    "Win+Space": "Windows input language switcher",
    "Win+Shift+S": "Windows Snipping Tool",
    "Ctrl+C": "standard Copy shortcut",
    "Ctrl+V": "standard Paste shortcut",
    "Ctrl+X": "standard Cut shortcut",
    "Ctrl+Z": "standard Undo shortcut",
    "Ctrl+A": "standard Select All shortcut",
    "Ctrl+S": "standard Save shortcut",
    "Ctrl+W": "standard Close Tab/Window shortcut",
    "Ctrl+Q": "standard Quit shortcut",
  },
  darwin: {
    "Cmd+Q": "quits the active app",
    "Cmd+W": "closes the active window",
    "Cmd+H": "hides the active app",
    "Cmd+M": "minimizes the active window",
    "Cmd+Tab": "app switcher",
    "Cmd+Shift+Tab": "app switcher",
    "Cmd+Space": "Spotlight search",
    "Option+Cmd+Esc": "Force Quit Applications",
    "Ctrl+Cmd+Q": "locks the screen",
    "Cmd+C": "standard Copy shortcut",
    "Cmd+V": "standard Paste shortcut",
    "Cmd+X": "standard Cut shortcut",
    "Cmd+Z": "standard Undo shortcut",
    "Cmd+A": "standard Select All shortcut",
    "Cmd+S": "standard Save shortcut",
  },
};

const SUGGESTIONS = {
  win32: {
    launcher: ["Ctrl+Alt+Space", "Alt+Shift+Space", "Ctrl+Shift+Space", "Ctrl+Alt+K", "Alt+Shift+K"],
    stop: ["Ctrl+Alt+Esc", "Ctrl+Alt+Shift+Esc", "Ctrl+Alt+X", "Alt+Shift+Esc"],
  },
  darwin: {
    launcher: ["Ctrl+Space", "Option+Space", "Ctrl+Option+Space", "Ctrl+Shift+Space", "Option+Shift+K"],
    stop: ["Ctrl+Option+Esc", "Ctrl+Shift+Esc", "Ctrl+Option+X", "Option+Shift+Esc"],
  },
};

const CLEAR_WORDS = new Set(["", "off", "none", "clear", "null", "empty", "disable", "disabled", "关闭", "關閉", "清空", "清除", "取消", "无", "無", "禁用", "停用"]);
const DEFAULT_WORDS = new Set(["default", "reset", "默认", "默認", "預設", "恢复默认", "恢復預設"]);

const KEY_ALIASES = {
  space: "Space", "空格": "Space", "空格键": "Space", "空格鍵": "Space", "空白": "Space", "空白键": "Space", "空白鍵": "Space",
  esc: "Esc", escape: "Esc", "退出": "Esc", "退出键": "Esc", "退出鍵": "Esc",
  enter: "Enter", return: "Enter", "回车": "Enter", "回車": "Enter", "换行": "Enter", "換行": "Enter", "↩": "Enter",
  tab: "Tab", "制表": "Tab", "製表": "Tab", "⇥": "Tab",
  backspace: "Backspace", "退格": "Backspace", "⌫": "Backspace",
  delete: "Delete", del: "Delete", "删除": "Delete", "刪除": "Delete",
  insert: "Insert", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
  up: "Up", "上": "Up", down: "Down", "下": "Down", left: "Left", "左": "Left", right: "Right", "右": "Right",
};
const PUNCT = new Set([";", "=", ",", "-", ".", "/", "`", "[", "\\", "]", "'"]);

export function suggestShortcut(kind, os = platform.name, avoid = []) {
  const list = (SUGGESTIONS[os] ?? SUGGESTIONS.darwin)[kind] ?? [];
  const skip = new Set(avoid.filter(Boolean).map((s) => s.toLowerCase()));
  return list.find((s) => !skip.has(s.toLowerCase())) ?? list[0];
}

export function voiceKeyLabel(code, os = platform.name) {
  const table = VOICE_KEYS[os] ?? VOICE_KEYS.darwin;
  return table[code]?.label ?? code;
}

export function parseVoiceKey(raw, os = platform.name) {
  const s = String(raw ?? "").trim();
  const norm = s.toLowerCase().replace(/\s+/g, " ");
  if (!norm) return { error: "ambiguous: ask the user which voice key they want" };
  if (DEFAULT_WORDS.has(norm)) {
    const code = (DEFAULTS[os] ?? DEFAULTS.darwin).voiceKey;
    return { code, label: voiceKeyLabel(code, os) };
  }
  const table = VOICE_KEYS[os] ?? VOICE_KEYS.darwin;
  for (const [code, info] of Object.entries(table)) {
    if (code.toLowerCase() === norm || info.aliases.includes(norm) || info.aliases.includes(norm.replace(/\s+/g, ""))) {
      return { code, label: info.label };
    }
  }
  const amb = (AMBIGUOUS_VOICE[os] ?? AMBIGUOUS_VOICE.darwin)[norm];
  if (amb) return { error: `ambiguous voice key "${s}": ${amb}` };
  const avail = Object.values(table).map((x) => x.label).join(", ");
  return { error: `"${s}" is not a valid voice key on this system. Available options: ${avail}. Suggestion: ${voiceKeyLabel((DEFAULTS[os] ?? DEFAULTS.darwin).voiceKey, os)}.` };
}

function tokenizeChord(raw) {
  const expanded = String(raw ?? "").trim()
    .replaceAll("⌃", " ctrl ")
    .replaceAll("⌥", " option ")
    .replaceAll("⇧", " shift ")
    .replaceAll("⌘", " cmd ")
    .replace(/加/g, "+");
  return expanded.split(/[\s+＋]+/).map((t) => t.trim()).filter(Boolean);
}

export function parseChord(raw, os = platform.name, kind = "launcher") {
  const s = String(raw ?? "").trim();
  const norm = s.toLowerCase();
  const fallback = suggestShortcut(kind, os);
  if (CLEAR_WORDS.has(norm)) {
    if (kind === "stop") return { error: `The stop-task shortcut cannot be cleared or disabled so you can always stop a running task. Suggestion: ${fallback}.` };
    return { error: `The command bar shortcut cannot be empty. Suggestion: ${fallback}.` };
  }
  if (DEFAULT_WORDS.has(norm)) {
    const chord = (DEFAULTS[os] ?? DEFAULTS.darwin)[kind];
    return { chord };
  }
  const tokens = tokenizeChord(s);
  if (!tokens.length) return { error: `ambiguous: ask the user which key combination they want (for example ${fallback})` };
  const mods = new Set();
  let key = null;
  for (const tok of tokens) {
    const t = tok.toLowerCase();
    if (t === "ctrl" || t === "control") { mods.add("Ctrl"); continue; }
    if (t === "alt" || t === "option" || t === "opt") { mods.add(os === "win32" ? "Alt" : "Option"); continue; }
    if (t === "shift") { mods.add("Shift"); continue; }
    if (t === "cmd" || t === "command") {
      if (os === "win32") return { error: `Command is not a Windows modifier key. Suggestion: ${fallback}.` };
      mods.add("Cmd");
      continue;
    }
    if (t === "win" || t === "windows" || t === "super" || t === "meta") {
      if (os !== "win32") return { error: `Win is not a macOS modifier key. Suggestion: ${fallback}.` };
      mods.add("Win");
      continue;
    }
    if (key) return { error: `"${s}" has more than one main key ("${key}" and "${tok}"). Use modifiers plus one key, such as ${fallback}.` };
    if (KEY_ALIASES[t]) key = KEY_ALIASES[t];
    else if (/^[a-z0-9]$/i.test(tok)) key = tok.toUpperCase();
    else if (/^f([1-9]|1\d|2[0-4])$/i.test(tok)) {
      const f = Number(tok.slice(1));
      if (os !== "win32" && f > 12) return { error: `${tok.toUpperCase()} is not supported on macOS (use F1–F12). Suggestion: ${fallback}.` };
      key = `F${f}`;
    } else if (PUNCT.has(tok)) key = tok;
    else return { error: `"${tok}" is not a recognized key name. Suggestion: ${fallback}.` };
  }
  if (!key) return { error: `"${s}" has no main key (only modifiers). Add a key, such as ${fallback}.` };
  const isFnKey = /^F\d+$/.test(key);
  const hasPrimary = os === "win32"
    ? mods.has("Ctrl") || mods.has("Alt") || mods.has("Win")
    : mods.has("Ctrl") || mods.has("Option") || mods.has("Cmd");
  if (!hasPrimary && !(os === "win32" && isFnKey)) {
    const need = os === "win32" ? "Ctrl, Alt, or Win" : "Ctrl, Option, or Cmd";
    return { error: `"${s}" needs at least one modifier (${need}). Suggestion: ${fallback}.` };
  }
  const order = os === "win32" ? ["Ctrl", "Alt", "Shift", "Win"] : ["Ctrl", "Option", "Shift", "Cmd"];
  const chord = [...order.filter((m) => mods.has(m)), key].join("+");
  const reserved = (RESERVED[os] ?? RESERVED.darwin)[chord];
  if (reserved) {
    return { error: `${chord} is reserved by the system (${reserved}) and cannot be used. Suggestion: ${suggestShortcut(kind, os, [chord])}.` };
  }
  return { chord };
}

// --- Request-response bridge & undo stack ---
let servicePort = Number(process.env.OPENSKYDIVE_PORT) || 18790;
const pending = new Map();
let lastUndo = null; // { os, previous: { launcher, stop, voiceKey } }

export const setShortcutPort = (port) => { if (Number(port) > 0) servicePort = Number(port); };
export const hasShortcutUndo = () => lastUndo !== null;
export const resetShortcutState = () => { lastUndo = null; for (const p of pending.values()) clearTimeout(p.timer); pending.clear(); };

export function resolveShortcutReply(body) {
  const id = String(body?.reqId ?? "");
  const entry = pending.get(id);
  if (!entry) return false;
  pending.delete(id);
  clearTimeout(entry.timer);
  entry.resolve(body);
  return true;
}

const SHORTCUT_WORDS = /快捷键|快速鍵|热键|熱鍵|语音键|語音鍵|语音输入键|語音輸入鍵|命令条|命令條|命令栏|命令欄|命令列|停止键|停止鍵|停止任务|停止任務|改键|改鍵|按键|按鍵|\b(shortcuts?|hotkeys?|keybinds?|voice\s*key|command\s*bar\s*(key|shortcut)|launcher\s*(key|shortcut)|stop\s*(key|shortcut))\b/i;
const UNDO_WORDS = /改回去|改回来|改回來|换回去|換回去|换回来|換回來|撤销|撤銷|撤回|还原|還原|恢复|恢復|\b(undo|revert|change\s+it\s+back|switch\s+back|restore)\b/i;
const BARE_UNDO = /^\s*(改回去|改回来|改回來|换回去|換回去|换回来|換回來|撤销|撤銷|撤回|还原|還原|undo|revert|change\s+it\s+back|switch\s+back)[\s。！!.?？]*$/i;
const EXTERNAL_TARGET = /系统设置|系統設定|system\s+settings|文件|檔案|\bfiles?\b|删掉|刪掉|删除|刪除|\bdelet(e|ed)\b|上一步|last\s+step|previous\s+step|浏览器|瀏覽器|\bbrowser\b|记事本|notepad|\b(word|excel|safari|chrome|edge|finder|notes|calculator)\b|重复|重複|\brepeat\b/i;

/** True only when the user's own command-bar words asked to change, inspect, reset, or undo shortcuts. */
export const wantsShortcutChange = (messages) => messages.some((m) =>
  m.role === "user" && typeof m.content === "string" && (SHORTCUT_WORDS.test(m.content) || (hasShortcutUndo() && BARE_UNDO.test(m.content))));

/** Strict gate for skipping macOS Screen Recording check: only a direct OpenSkydive shortcut request with no external app/file/OS target. */
export function isDirectShortcutOnly(instruction) {
  const s = String(instruction ?? "").trim();
  if (!s || EXTERNAL_TARGET.test(s)) return false;
  if (hasShortcutUndo() && BARE_UNDO.test(s)) return true;
  return /快捷键|快速鍵|热键|熱鍵|语音键|語音鍵|语音输入键|語音輸入鍵|命令条|命令條|命令栏|命令欄|命令列|停止键|停止鍵|改键|改鍵|\b(shortcuts?|hotkeys?|keybinds?|voice\s*key|launcher\s*(key|shortcut)|stop\s*(key|shortcut))\b/i.test(s);
}

export function validateShortcutArgs(a = {}, os = platform.name) {
  const action = a.shortcuts_action != null ? String(a.shortcuts_action).trim().toLowerCase() : null;
  if (action && !["reset", "undo", "current"].includes(action)) {
    return { error: "shortcuts_action must be one of reset, undo, current" };
  }
  if (action === "undo") {
    if (!lastUndo) return { error: "There is no recent shortcut change to undo." };
    return { action: "undo", query: { launcherHotkey: lastUndo.previous.launcher, stopHotkey: lastUndo.previous.stop, voiceKey: lastUndo.previous.voiceKey, shortcutAction: "undo" } };
  }
  if (action === "reset" || action === "current") {
    return { action, query: { shortcutAction: action } };
  }
  const query = {};
  const parsed = {};
  if (a.launcher_shortcut !== undefined && a.launcher_shortcut !== null) {
    const r = parseChord(a.launcher_shortcut, os, "launcher");
    if (r.error) return r;
    query.launcherHotkey = r.chord;
    parsed.launcher = r.chord;
  }
  if (a.stop_shortcut !== undefined && a.stop_shortcut !== null) {
    const r = parseChord(a.stop_shortcut, os, "stop");
    if (r.error) return r;
    query.stopHotkey = r.chord;
    parsed.stop = r.chord;
  }
  if (parsed.launcher && parsed.stop && parsed.launcher.toLowerCase() === parsed.stop.toLowerCase()) {
    return { error: `Launcher and stop shortcuts cannot use the same key (${parsed.launcher}). Suggestion: keep stop as ${suggestShortcut("stop", os, [parsed.launcher])}.` };
  }
  if (a.voice_key !== undefined && a.voice_key !== null) {
    const r = parseVoiceKey(a.voice_key, os);
    if (r.error) return r;
    query.voiceKey = r.code;
    parsed.voiceKey = r.code;
  }
  return { action: "set", query, parsed };
}

export async function applyShortcuts(args, { os = platform.name, open = platform.openAppLink, port = servicePort, timeoutMs = 3500 } = {}) {
  const v = validateShortcutArgs(args, os);
  if (v.error) return `error: ${v.error}`;
  const reqId = randomUUID();
  const params = new URLSearchParams({ ...v.query, reqId, port: String(port) });
  const link = `openskydive://set?${params}`;
  const replyPromise = new Promise((resolve) => {
    const timer = setTimeout(() => { pending.delete(reqId); resolve({ timeout: true }); }, timeoutMs);
    timer.unref?.();
    pending.set(reqId, { resolve, timer });
  });
  try {
    await open(link);
  } catch (e) {
    const entry = pending.get(reqId);
    if (entry) { clearTimeout(entry.timer); pending.delete(reqId); }
    return `error: ${e.message}`;
  }
  const reply = await replyPromise;
  if (reply?.timeout) return "error: OpenSkydive app did not confirm the shortcut change; make sure OpenSkydive is running.";
  if (!reply?.ok) {
    const sug = reply?.suggestion ? ` Suggestion: ${reply.suggestion}.` : "";
    return `error: ${reply?.reason || "shortcut change was refused"}.${sug}`;
  }
  if (v.action === "current") {
    const c = reply.current ?? {};
    return `ok: current shortcuts — launcher: ${c.launcher}, stop: ${c.stop}, voice key: ${voiceKeyLabel(c.voiceKey, os)}`;
  }
  if (reply.previous) lastUndo = { os, previous: reply.previous };
  const c = reply.current ?? {};
  if (v.action === "undo") {
    return `ok: shortcuts restored (launcher: ${c.launcher}, stop: ${c.stop}, voice key: ${voiceKeyLabel(c.voiceKey, os)}); confirm in one short sentence`;
  }
  if (v.action === "reset") {
    return `ok: shortcuts restored to defaults (launcher: ${c.launcher}, stop: ${c.stop}, voice key: ${voiceKeyLabel(c.voiceKey, os)}); confirm in one short sentence`;
  }
  const changed = [];
  if (v.parsed?.launcher) changed.push(`open command bar: ${c.launcher ?? v.parsed.launcher}`);
  if (v.parsed?.stop) changed.push(`stop task: ${c.stop ?? v.parsed.stop}`);
  if (v.parsed?.voiceKey) changed.push(`voice key: ${voiceKeyLabel(c.voiceKey ?? v.parsed.voiceKey, os)}`);
  return `ok: shortcut updated (${changed.join(", ")}); confirm the new shortcut in one short sentence`;
}
