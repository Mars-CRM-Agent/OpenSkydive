// change_settings: the deciders' way to change OpenSkydive's own app settings in place, the ones the
// Settings window holds as switches and pickers: the interface language, the Dock icon, the bar's
// focus and voice options. The macOS app applies them from openskydive://set (app/, SettingsLink.swift),
// the Windows app likewise (app-win, SettingsLink.cs). On macOS a new interface language shows at once,
// the command bar included; on Windows, as in its Settings window, once the app is opened again.
// Windows has no Dock: show_in_dock is refused there. The bar's size stays with resize_bar (bar.js).
import { platform } from "../platform/index.js";
import { PACES, cleanVoice, describeVoice, offered, paceNote } from "./voiceconf.js";
import { SHORTCUT_ARGS, hasShortcutArgs, wantsShortcutChange, applyShortcuts } from "./shortcuts.js";
import { iconClickChange, iconClickHelp, iconClickProperty } from "./iconclick.js";

export const LANGUAGES = { system: "the macOS language", en: "English", "zh-Hans": "简体中文", "zh-Hant": "繁體中文" };

/** change_settings' description for this system (os: "darwin" or "win32"): Windows follows its own language, has no
 * Dock and shows a new language once the app is opened again. */
export const appSettingsHelp = (os = platform.name, win = os === "win32") => "Change OpenSkydive's own settings in place, without opening the Settings window: " +
  `language (the interface language; system follows ${win ? "Windows" : "macOS"}, for 跟随系统, 自适应 or automatic), ${win ? "" : "show_in_dock, "}` +
  "listen_on_open (start listening when the bar opens), " + iconClickHelp(win) +
  "speak_replies (voice feedback on or off; for \"别说话了\" or \"stop talking\" it is false), " +
  "voice_name, voice_pace and voice_volume (your own voice: a voice by id, male or female, slow/normal/fast, quieter/louder or a percent; for \"换成男声\", \"换个温柔的声音\", \"换成远山\", \"说慢一点\", \"小声一点\"; voice_name current tells which voice you speak in, for \"你现在是什么声音\"), " +
  "voice_rewrite (fix what the user said before sending), speech_language (voice input language: a locale such as zh-CN or en-US, or auto) " +
  "message_seconds (how long a finished task's result stays on screen before it disappears, 2 to 60 seconds; for \"消息保留久一点\" or \"来不及看\" as a setting), " +
  "results_at_bar (show results under the command bar, where the user looks, or off: next to where the task acted), " +
  "click_marks (once the user asks to mark the screen, a click also takes a marked shot; for \"关闭点击标注\" it is false, \"打开点击标注\" true) and " +
  "word_marks (once the user asks to mark, saying \"this\"/\"这里\" takes one; marking itself starts only when the user asks, \"标注一下\", and stops with \"关闭标注\", which the app handles without you), " +
  `and shortcuts: launcher_shortcut (open/close command bar, e.g. ${win ? "Alt+Space" : "Option+Space"}), stop_shortcut (stop current task, cannot be cleared), voice_key (${win ? "LeftAlt, LeftCtrl, RightCtrl, RightAlt, Off" : "leftControl, fn, leftOption, rightOption, rightCommand, off"}), or shortcuts_action (reset, undo for \"改回去\", current). ` +
  "If a shortcut request is ambiguous (e.g. does not name which shortcut, or says Alt/Ctrl without left or right for voice_key), ask one short clarifying question instead of guessing. " +
  "To see the last reply again (\"再说一遍\", \"刚才说什么\") the apps reshow it themselves: that is not a settings change. " +
  "Use it when the user asks to change one of these for OpenSkydive, this app or this command bar (\"把 OpenSkydive 的语言换成中文\") and names no other app. " +
  `Give only the settings the user asked for. ${win ? "A new language shows once OpenSkydive is opened again" : "A new language shows at once, without a relaunch"}. ` +
  "The command bar's size or text size is resize_bar. " +
  "Who decides the command bar's tasks is also here: decider (auto, mcp for an MCP agent such as Claude Code, local for the built-in planner, current to tell which), " +
  "decider_agent (the agent to connect and let decide: Claude Code, Codex, Antigravity; Claude Code is started in the background if needed), " +
  "planner_model (the built-in planner's model by name, such as Mars-Live or Flare) and claude_model (Claude Code's model: opus, sonnet, haiku). " +
  "For \"切换到 MCP 模式，接 Claude Code\", \"用内置模型\", \"切回自动\" or \"现在用的是什么模式\": these change OpenSkydive itself, so never type or click in another app for them; " +
  "the result says what decides now, and a switch that did not happen says so.";
export const APP_SETTINGS_HELP = appSettingsHelp();

/** The result card's auto-dismiss time, as the apps clamp it (OutputExpiry.swift, OutputExpiry.cs). */
export const MESSAGE_SECONDS = { min: 2, max: 60 };
const BOOL = (what) => ({ type: "boolean", description: what });
/** change_settings' arguments for this system: no show_in_dock on Windows. */
export const appSettingsProperties = (os = platform.name, win = os === "win32") => ({
  language: { type: "string", enum: Object.keys(LANGUAGES), description: `interface language; system follows ${win ? "Windows" : "macOS"}` },
  ...(!win && { show_in_dock: BOOL("show OpenSkydive in the Dock and the app switcher") }),
  listen_on_open: BOOL("start listening when the command bar opens"),
  icon_click: iconClickProperty(win),
  speak_replies: BOOL("voice feedback: you speak as you work"),
  voice_name: { type: "string", description: "your voice: current, male, female, default, or a voice by id or name (" +
    offered().map((x) => `${x.id}: ${x.name["zh-Hans"]} / ${x.name.en}, ${x.gender}, ${x.style.en.toLowerCase()}`).join("; ") +
    "); male or female picks another voice of that gender; when the user names a trait (温柔, 低沉, bright) pick the voice that fits best; default is the default voice; current changes nothing and tells which voice you speak in" },
  voice_pace: { type: "string", enum: PACES, description: "how fast you speak" },
  voice_volume: { type: "string", description: "voice loudness: quieter, louder, or a percent from 0 to 100" },
  voice_rewrite: BOOL("rewrite what the user says before sending"),
  speech_language: { type: "string", description: "voice input language: a locale such as zh-CN, en-US, zh-TW, or auto" },
  results_at_bar: BOOL("show results under the command bar (true) or next to where the task acted (false)"),
  click_marks: BOOL("while the user has asked to mark the screen, a click also takes a marked shot (点击标注)"),
  word_marks: BOOL("while the user has asked to mark the screen, saying this/here (这个/这里) takes a marked shot"),
  message_seconds: { type: "integer", minimum: MESSAGE_SECONDS.min, maximum: MESSAGE_SECONDS.max, description: "seconds a finished task's result stays on screen before it disappears" },
  launcher_shortcut: { type: "string", description: `shortcut to open or close the command bar (e.g. ${win ? "Alt+Space, Ctrl+Alt+Space" : "Option+Space, Ctrl+Space"}, or default)` },
  stop_shortcut: { type: "string", description: `shortcut to stop the current task (e.g. ${win ? "Ctrl+Alt+Esc" : "Ctrl+Option+Esc"}, or default; cannot be cleared or disabled)` },
  voice_key: { type: "string", description: `single modifier key for voice input (${win ? "LeftAlt, LeftCtrl, RightCtrl, RightAlt, Off" : "leftControl, fn, leftOption, rightOption, rightCommand, off"}, or default)` },
  decider: { type: "string", enum: ["auto", "mcp", "local", "current"], description: "who decides the command bar's tasks: auto (an attached MCP agent, else the built-in planner), mcp (only the MCP agent), local (the built-in planner), current (tell, change nothing)" },
  decider_agent: { type: "string", description: "the MCP agent to decide: Claude Code, Codex or Antigravity (Claude Code is started in the background when it is not connected)" },
  planner_model: { type: "string", description: "the built-in planner's model by name (a hosted model, a key's model or a live video service such as Mars-Live)" },
  claude_model: { type: "string", description: "Claude Code's model: opus, sonnet or haiku" },
  shortcuts_action: { type: "string", enum: ["reset", "undo", "current"], description: "reset restores default shortcuts, undo reverts the last shortcut change (\"改回去\"), current reads current shortcuts" },
});
export const APP_SETTINGS_PROPERTIES = appSettingsProperties();

// Tool argument -> link query name.
const KEYS = { language: "language", show_in_dock: "showInDock", listen_on_open: "listenOnOpen", speak_replies: "speakReplies", voice_rewrite: "voiceRewrite", speech_language: "speechLanguage", message_seconds: "messageSeconds", results_at_bar: "resultsAtBar", click_marks: "pointClickMarks", word_marks: "pointShots" };
const LOCALE = /^[a-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/;

// The voice and pace live in the service's config (voiceconf.js); RunManager registers the saver and the reader.
let saveVoice = null;
let readVoice = () => null;
let refreshVoices = async () => {};
// Who decides (decidermode.js applyDecider through RunManager, decider-hooks.js): (request, zh) -> {ok, text}.
let deciderControl = null;
export const setDeciderControl = (fn) => { deciderControl = fn; };
export const DECIDER_ARGS = ["decider", "decider_agent", "planner_model", "claude_model"];
// The user's own words name the decider or a model: only then may a decider argument change anything (founder
// 2026-12-25: a web page, a file or an outside agent never switches who decides).
const DECIDER_WORDS = /\bmcp\b|决策|決策|模式|规划器|規劃器|内置|內置|內建|claude|克劳德|codex|antigravity|opus|sonnet|haiku|模型|\b(decider|planner|built[- ]?in|mode|model|agent)\b/i;
export const wantsDeciderChange = (said = []) => said.some((t) => typeof t === "string" && DECIDER_WORDS.test(t));
export const setVoiceSaver = (fn, read, refresh) => { saveVoice = fn; if (read) readVoice = read; if (refresh) refreshVoices = refresh; };

// Tool arguments -> {query: {linkKey: value}, said: [...], voice?: {name?, pace?}} or {error} for the model.
export function settingsChange(a = {}, os = platform.name) {
  if (os === "win32" && a.show_in_dock != null) return { error: "show_in_dock is a macOS setting: Windows has no Dock" };
  const query = {};
  const said = [];
  let voice;
  const current = readVoice()?.name ?? "";
  if (/^current$/i.test(String(a.voice_name ?? ""))) {
    if (a.voice_pace == null) return { current: `you speak in ${describeVoice(current)}, pace ${readVoice()?.pace ?? "normal"}` };
    delete a.voice_name;
  }
  if (a.icon_click != null) {
    const c = iconClickChange(a.icon_click, os);
    if (c.error || c.current) return c;
    query.iconClick = c.value;
    said.push(c.said);
  }
  if (a.voice_name != null || a.voice_pace != null) {
    try { voice = cleanVoice({ name: a.voice_name, pace: a.voice_pace }, current) ?? {}; } catch (e) { return { error: e.message }; }
    if (a.voice_name != null) said.push(`voice: ${describeVoice(voice.name ?? "")}`);
    if (a.voice_pace != null) said.push(`pace: ${a.voice_pace}`);
    voice = { ...(a.voice_name != null && { name: voice.name ?? "" }), ...(a.voice_pace != null && { pace: a.voice_pace }) };
  }
  if (a.voice_volume != null) {
    const v = String(a.voice_volume).trim().toLowerCase().replace(/%$/, "");
    const n = Number(v);
    if (!["quieter", "louder"].includes(v) && !(Number.isInteger(n) && n >= 0 && n <= 100)) return { error: "voice_volume must be quieter, louder or a percent from 0 to 100" };
    query.voiceVolume = v === "quieter" ? "down" : v === "louder" ? "up" : String(n);
    said.push(`voice volume: ${v === "quieter" || v === "louder" ? v : `${n}%`}`);
  }
  for (const [arg, key] of Object.entries(KEYS)) {
    const v = a[arg];
    if (v === undefined || v === null) continue;
    if (arg === "language") {
      if (!(v in LANGUAGES)) return { error: `language must be one of ${Object.keys(LANGUAGES).join(", ")}` };
      query[key] = v;
      said.push(`interface language: ${v === "system" && os === "win32" ? "the Windows language" : LANGUAGES[v]}`);
    } else if (arg === "speech_language") {
      const s = String(v).trim();
      if (s !== "auto" && !LOCALE.test(s)) return { error: "speech_language must be a locale such as zh-CN or en-US, or auto" };
      query[key] = s === "auto" ? "" : s.replaceAll("_", "-");
      said.push(`voice input language: ${s === "auto" ? "automatic" : s}`);
    } else if (arg === "message_seconds") {
      const n = Number(v);
      if (!Number.isInteger(n) || n < MESSAGE_SECONDS.min || n > MESSAGE_SECONDS.max) return { error: `message_seconds must be a whole number from ${MESSAGE_SECONDS.min} to ${MESSAGE_SECONDS.max}` };
      query[key] = String(n);
      said.push(`results disappear after ${n} s`);
    } else {
      if (typeof v !== "boolean") return { error: `${arg} must be true or false` };
      query[key] = String(v);
      said.push(`${arg}: ${v ? "on" : "off"}`);
    }
  }
  if (!said.length) return { error: `give at least one of ${[...Object.keys(KEYS), "icon_click", "voice_name", "voice_pace", "voice_volume", ...SHORTCUT_ARGS].join(", ")} (the bar's size is resize_bar)` };
  return { query, said, ...(voice && { voice }) };
}

export const settingsLink = (c) => `openskydive://set?${new URLSearchParams(c.query)}`;

export function settingsNote(c, os = platform.name) {
  const shows = os === "win32" ? "; OpenSkydive shows the new language once it is opened again (Quit from the tray icon, then start it)" : "; the interface shows the new language now";
  const live = "language" in c.query ? shows : "";
  return `ok: OpenSkydive settings changed (${c.said.join(", ")})${live}`;
}

// Runs the tool: the result text for the model; throws when the app cannot be reached.
// said: the user's own words in the run (decider arguments need them).
export async function changeSettings(args, open = platform.openAppLink, { said = [] } = {}) {
  if (DECIDER_ARGS.some((k) => args?.[k] != null)) {
    const d = Object.fromEntries(DECIDER_ARGS.filter((k) => args[k] != null).map((k) => [k, args[k]]));
    const other = Object.fromEntries(Object.entries(args).filter(([k]) => !DECIDER_ARGS.includes(k)));
    let note;
    if (!wantsDeciderChange(said)) note = "error: who decides changes only when the user asks for it in their own words";
    else if (!deciderControl) note = "error: who decides is set in OpenSkydive's service, which is not reachable here";
    else {
      const zh = said.some((t) => /[\u3400-\u9fff]/.test(t));
      const r = await deciderControl({ decider: d.decider, agent: d.decider_agent, model: d.planner_model, claudeModel: d.claude_model }, zh);
      note = `${r.ok ? "ok" : "error"}: ${r.text} Tell the user exactly this.`;
    }
    if (!Object.keys(other).length) return note;
    return `${note}; ${await changeSettings(other, open, { said })}`;
  }
  if (hasShortcutArgs(args)) {
    const shortcutNote = await applyShortcuts(args, { open });
    const other = Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => !SHORTCUT_ARGS.includes(k)));
    if (!Object.keys(other).length || shortcutNote.startsWith("error:")) return shortcutNote;
    const rest = await changeSettings(other, open);
    return `${shortcutNote}; ${rest}`;
  }
  if (args?.voice_name != null) await refreshVoices().catch(() => {}); // the voices the account offers now
  const c = settingsChange(args);
  if (c.error) return `error: ${c.error}`;
  if (c.current) return `ok: ${c.current}`;
  if (c.voice) {
    if (!saveVoice) return "error: the live model's voice is set in OpenSkydive's service, which is not reachable here";
    const v = saveVoice(c.voice);
    if (!Object.keys(c.query).length) return `ok: ${c.said.join(", ")}; your answer is spoken in the new voice now (with live video, from the next task); confirm the change in one short sentence, in the language of the user's request${paceNote(v) ? `; from now on: ${paceNote(v)}` : ""}`;
  }
  if (Object.keys(c.query).length) await open(settingsLink(c));
  return settingsNote(c) + (c.voice ? " (the voice speaks your answer now; with live video, from the next task)" : "");
}

// The built-in planner is offered change_settings once the user named settings or one of them: a small
// model given the tool also "fixes" settings on unrelated tasks.
const WORDS = /声音|聲音|音量|大声|大聲|小声|小聲|说慢|說慢|说快|說快|语速|語速|男声|女声|男聲|女聲|设置|設定|偏好|配置|语言|語言|中文|英文|英语|英語|简体|簡體|繁体|繁體|自适应|自適應|跟随系统|跟隨系統|程序坞|程式塢|聆听|聆聽|听写|播报|播報|朗读|朗讀|語音|语音|消失|消息|訊息|图标|圖示|圖像|点击标注|點擊標註|(打开|关闭|打開|關閉|开启|開啟)[^，。,.]{0,4}(标注|標註)|\b(icon|click marks?|settings?|preferences|language|english|chinese|dock|listen(ing)?|voice|speech|speak|tts|read\s+aloud|disappear|dismiss|slower|faster|louder|quieter|volume)\b/i;
const DECIDER_TALK = /\bmcp\b|决策|決策|模式|规划器|規劃器|内置|內置|內建|claude|克劳德|codex|antigravity|opus|sonnet|haiku|\b(decider|planner|built[- ]?in)\b/i;
// A voice named by itself ("换成极光", "use Atlas") also counts.
const named = (text) => offered().some((x) => Object.values(x.name).some((n) => text.toLowerCase().includes(n.toLowerCase())));
export const wantsAppSettings = (messages) => wantsShortcutChange(messages) || messages.some((m) => m.role === "user" && typeof m.content === "string" && (WORDS.test(m.content) || DECIDER_TALK.test(m.content) || named(m.content)));
