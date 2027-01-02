// The planner's tools. Each has a strict, flat schema (small local models invent step shapes
// when given a loose one) and maps to one Engine plan, so every action keeps the engine's
// background execution, local waits and step events. Invalid arguments come back to the model
// as a tool error, never reach the executor.
import { platform } from "../platform/index.js";
import { controlSteps } from "./control-keys.js";
import { singleEvalText } from "./calc.js";
import { neverOpened, neverOpenedText } from "../executor/highrisk.js";
import { webTarget } from "./weblink.js";
import { wideNewlines } from "./newlines.js";
export { openWeb } from "./weblink.js";
export { browserPlan } from "./browser.js";
import { penLines } from "../engine.js";
import { barHelp, BAR_PROPERTIES, wantsResize } from "./bar.js";
import { PLACE_HELP, PLACE_PROPERTIES } from "./barplace.js";
import { appSettingsHelp, appSettingsProperties, wantsAppSettings } from "./appsettings.js";
import { PRODUCT_DOCS_HELP, PRODUCT_DOCS_PROPERTIES, wantsProductDocs } from "./product-docs.js";
import { FORWARD_POINTS_HELP, FORWARD_POINTS_PROPERTIES, wantsForward } from "../point/agent-tool.js";
import { MARK_HELP, MARK_PROPERTIES, wantsMark } from "../point/mark.js";
export { wantsMark };
import { wantsBoard } from "../point/board-words.js";
export { boardWords } from "../point/board-words.js";
import { drawTarget, wantsScreenDraw } from "../point/screen-draw.js";
export { drawTarget, screenDrawNote } from "../point/screen-draw.js";
import { hiddenNativeTools, isNativeTool, nativeTools } from "./native-tools/index.js";

// Shared with the channel tool of the same name (channel.js), so every decider reads one rule.
export const SETTINGS_HELP = "Open OpenSkydive's own Settings window (models, voice, shortcuts, permissions) in front of the user. " +
  "Use it when the user asks for OpenSkydive's settings, or for settings without naming another app; System Settings is a different app.";

// How an app is named on each system. A Mac bundle id on Windows sent a Live run after com.apple.calculator (#21).
export const appParam = (os = platform.name) => ({ type: "string", description: os === "win32"
  ? "App name as the Start menu shows it, in the system's language (计算器 or Calculator), its image name (mspaint.exe) or AppUserModelID"
  : "App bundle id (com.apple.calculator) or name (Calculator)" });
// press_key repeat: one call presses the key this many times, in order (step frames, pages, list rows).
export const MAX_REPEAT = 100;
export const WEB = {
  url: { type: "string", description: "Optional, browsers only: a web address to open (pinterest.com or https://…): one the user gave, one you read on a page, or a well-known site's main address. Never make up a subdomain or path; when you are not sure of the address, use search" },
  search: { type: "string", description: "Optional, browsers only: words to search the web for (the browser's search page opens with them)" },
};
const REPEAT = { type: "integer", description: `Press it this many times in a row (1-${MAX_REPEAT}, default 1)` };
const KEYS_SEQ = { type: "array", items: { type: "string" }, description: "Optional sequence of keys to press in order (e.g. [\"Up\", \"Left\", \"Down\", \"Right\"]); repeat repeats the whole sequence" };
// type_text to: in a chat app the text goes into a chat's message box only when it names the chat (src/chatguard.js).
const TO = { type: "string", description: "In a chat app (QQ, Telegram, Slack…), the contact or group a message is for, exactly as the chat shows its name; typing into a message box is refused without it or when another chat is open. Leave it out when typing into a search box." };

/** The system's words in the prompts and tool descriptions: macOS and cmd+ on the Mac, Windows and ctrl+ on Windows. */
const WINDOW = { type: "string", description: "WeChat on a Mac only: the exact title of a chat's own window (observe lists them), so the keys go to that chat even when WeChat blocks screenshots" };

export function osWords(os = platform.name) {
  return os === "win32"
    ? { os: "Windows", mod: "ctrl", keys: "ctrl+a, ctrl+c", close: "Use it instead of press_key ctrl+w or alt+f4.", browser: "Edge",
      calc: " Windows Calculator in Standard mode evaluates left-to-right without operator precedence (3+4*5= gives 35, not 23): for mixed + or - with * or / or parentheses, either switch Calculator to Scientific mode (open the navigation menu and choose Scientific) or enter higher-precedence operations first (for example, 4*5+3=).",
      rename: "To rename an item in a list (a file in File Explorer), click it, press F2 to start editing, type the new name, then press Return; the extension stays, so type the new name without it." }
    : { os: "macOS", mod: "cmd", keys: "cmd+a, ctrl+c", close: "press_key cmd+w or cmd+q does not close a background app.", browser: "Safari",
      calc: "",
      rename: "To rename an item in a list (a file in a Finder window), click its name, press Return to start editing, type the new name, then press Return; a file name is edited without its extension, which stays, so type the new name without the extension." };
}
const fn = (name, description, properties, required) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });

/** The planner's tools for this system (os: "darwin" or "win32"). */
export const agentTools = (os = platform.name, w = osWords(os), APP = appParam(os)) => [
  fn("observe", "Read the app's accessibility tree: numbered elements with their text and values (a line break inside a value shows as ¶; in some apps as a space). Set screenshot true to also see the window.",
    { app: APP, screenshot: { type: "boolean" } }, ["app"]),
  fn("click", "Click one element: give element (index from observe), or description (found by vision on a screenshot), or x and y (window screenshot pixels). " +
    "For a pop-up or menu button element, option is the title of the menu item to choose (one call opens the menu and picks it); clicking one without option answers its menu's items. " +
    "double true double-clicks: it opens an item in a list (a file) or adds an item from a library (an action into a shortcut) where a single click only selects it.",
    { app: APP, element: { type: "integer" }, description: { type: "string" }, x: { type: "number" }, y: { type: "number" }, option: { type: "string" }, double: { type: "boolean" } }, ["app"]),
  fn("type_text", "Type text into the focused field of the app (the field you clicked last). A tab (\\t) in text presses Tab and a newline (\\n) presses Return.", { app: APP, text: { type: "string" }, to: TO, ...(os !== "win32" && { window: WINDOW }) }, ["app", "text"]),
  fn("fill_password", "Fill the focused password field with the password the user saved for site in the system's password store (Keychain, or Credential Manager on Windows). The password never reaches you. Click the password field first. Never ask the user for a password.",
    { app: APP, site: { type: "string", description: "The address the password is saved under, e.g. github.com" }, account: { type: "string", description: "The user name, when the user saved several for the site" } }, ["app", "site"]),
  fn("press_key", `Press one key or chord, e.g. Return, Escape, Tab, ${w.keys}, or a sequence via keys.`, { app: APP, key: { type: "string" }, keys: KEYS_SEQ, repeat: REPEAT, ...(os !== "win32" && { window: WINDOW }) }, ["app"]),
  fn("scroll", "Scroll an element (index) in a direction by pages.",
    { app: APP, element: { type: "integer" }, direction: { type: "string", enum: ["up", "down", "left", "right"] }, pages: { type: "number" } }, ["app", "element", "direction"]),
  fn("wait_for", "Wait until the app shows text (contains), stops showing text (gone), or a yes/no question about the screen becomes yes (question).",
    { app: APP, contains: { type: "string" }, gone: { type: "string" }, question: { type: "string" }, timeout_ms: { type: "integer" } }, ["app"]),
  fn("open_app", "Launch an app in the background (it is never brought to the front). Pass file (a local path, ~ allowed) to open that file directly in the app. " +
    "In a browser, pass url to open a website, or search to search the web for words: the browser shows the page (Chrome and Edge come to the front) and the result says which page it shows.",
    { app: APP, file: { type: "string", description: "Optional local file path to open in the app (~ expands to the home folder)" }, ...WEB }, ["app"]),
  fn("activate_app", "Bring an app to the front, launching it if needed. This moves the user's focus: use it only when the user asks to switch to, show or bring up an app.",
    { app: APP }, ["app"]),
  fn("draw", "Draw on an open drawing canvas with the real mouse (select the pen first). lines: the whole picture as polylines in window screenshot pixels, the coordinates of observe's screenshot, e.g. [[[100, 200], [140, 180], [180, 200]], ...]. The app is in front while drawing; the previous app comes back after.",
    { app: APP, lines: { type: "array", items: { type: "array", items: { type: "array", items: { type: "number" } } } } }, ["app", "lines"]),
  fn("quit_app", "Quit an app, as its Quit menu command does: all its windows and tabs close and it stops running (a browser with many tabs closes at once). " +
    `Use it when the user asks to close or quit an app. ${w.close} Do not observe the app afterwards: the result already says whether it quit.`,
    { app: APP }, ["app"]),
  fn("open_settings", SETTINGS_HELP, {}, []),
  fn("resize_bar", barHelp(os), BAR_PROPERTIES, []),
  fn("place_bar", PLACE_HELP, PLACE_PROPERTIES, ["target"]),
  fn("change_settings", appSettingsHelp(os), appSettingsProperties(os), []),
  fn("product_docs", PRODUCT_DOCS_HELP, PRODUCT_DOCS_PROPERTIES, []),
  fn("forward_points", FORWARD_POINTS_HELP, FORWARD_POINTS_PROPERTIES, []),
  fn("mark_screen", MARK_HELP, MARK_PROPERTIES, []),
  ...nativeTools(os),
];
export const AGENT_TOOLS = agentTools();

// activate_app moves the user's focus, so it exists only once the user asked for the front in
// words: given the tool, small models also activate apps they could operate in the background.
const FRONT = /前台|最前|前面|切到|切去|切回|切换|换到|跳到|回到|调出|调回|叫出|唤出|唤起|显示出|置顶|\b(front|foreground|switch (?:back )?to|go (?:back )?to|bring|show me|activate|focus)\b/i;
export const wantsFront = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && FRONT.test(m.content));
// draw also moves the pointer and the front app, and needs a planner that can design a figure as
// coordinates: it exists once the user asked for a picture and only for such a planner (canDraw). A picture on
// the screen itself ("在我屏幕上画…") is a mark_screen drawing instead (point/screen-draw.js).
// The newest words about a picture decide. A figure for a question goes on the screen board, a picture on the screen itself and a line under
// something on the page ("给第二行下面画一条线") are drawn there (screen-draw.js drawTarget): none of them opens a canvas app.
export const wantsDraw = (messages) => drawTarget(messages.filter((m) => m.role === "user").map((m) => m.content)) === "canvas" && !wantsBoard(messages);
// quit_app closes every window and tab of an app, so it exists once the user asked to close or quit
// something, and only where the executor can quit (macOS).
const QUIT = /关(闭|掉|了|上|一下)|退出|關(閉|掉|了|上)|\b(close|quit|exit)\b/i;
export const wantsQuit = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && QUIT.test(m.content));
// open_settings brings a window up, so like activate_app it exists once the user named settings.
const SETTINGS = /设置|設定|偏好|配置|\b(settings?|preferences|prefs|config(uration)?)\b/i;
export const wantsSettings = (messages) => messages.some((m) => m.role === "user" && typeof m.content === "string" && SETTINGS.test(m.content));
// shots: the run carries point shots (context.point), so forward_points and mark_screen are offered whatever the words.
// screenDraw: the run draws on the screen (context.screenDraw, from the thread's words): mark_screen, never draw,
// until the run's own words name an app to draw in.
export function toolsFor(messages, { canDraw = false, drawing = false, canQuit = false, shots = false, screenDraw = false } = {}) {
  const onScreen = screenDraw ? drawTarget(messages.filter((m) => m.role === "user").map((m) => m.content)) !== "canvas" : wantsScreenDraw(messages);
  const hide = new Set([...(canQuit && wantsQuit(messages) ? [] : ["quit_app"]), ...(wantsFront(messages) ? [] : ["activate_app"]), ...(canDraw && !onScreen && (drawing || wantsDraw(messages)) ? [] : ["draw"]),
    ...(wantsSettings(messages) ? [] : ["open_settings"]), ...(wantsResize(messages) ? [] : ["resize_bar"]),
    ...(wantsAppSettings(messages) ? [] : ["change_settings"]), ...(wantsProductDocs(messages) ? [] : ["product_docs"]), ...(shots || wantsForward(messages) ? [] : ["forward_points"]),
    ...(shots || onScreen || wantsMark(messages) ? [] : ["mark_screen"]),
    ...hiddenNativeTools(messages, platform.name)]);
  return AGENT_TOOLS.filter((t) => !hide.has(t.function.name));
}

// Added to the system prompt when the user asks for a picture. The canvas words follow the system
// (Paint on Windows, Notes on a Mac); the composition rules are the same everywhere.
const CANVAS = {
  darwin: "Open a canvas first (in Notes: a new note, then the drawing or Markup button, then the pen; a button missing from a narrow window's toolbar is in its last pop-up button: click that to list the hidden items, then click it again with option set to the item)",
  win32: "Open a canvas first (Paint: open_app mspaint, 画图 on a Chinese system; Paint starts with the brush selected and its toolbar takes no background clicks, so do not click tools: draw on the white canvas)",
};
export function drawNote(canDraw, os = platform.name) {
  return canDraw
    ? `\n\nThe user asked for a picture. ${CANVAS[os] ?? CANVAS.darwin}, observe with screenshot to see the empty canvas (the observe result names the canvas rectangle in that screenshot's pixels), then design the whole figure as polylines in that screenshot's pixels and draw it with one draw call. Compose before you write points: pick the figure's box first, centred in the canvas and about two thirds of its size, with a margin on every side; a ground line under wheels or feet anchors it. Parts that touch share their points (a rider on the seat, a frame meeting each wheel's hub, the neck meeting the body). Curves need many points (one every 5-15 px, at least 32 on a circle); bends under 50° are drawn as smooth curves, sharper turns as corners. 20-80 strokes make a clear line drawing. A figure that goes past the canvas edge is scaled and centred to fit. Check the result on the screenshot the draw call returns.`
    : `\n\nThe user asked for a picture, but this planner runs on a small local model that cannot design one. Do not try to draw with clicks or drags. Answer in one sentence, in the user's language, that drawing needs a stronger model deciding the command bar: run \`openskydive claude\` (Claude Code), or choose a hosted model in Settings.`;
}

const str = (v) => typeof v === "string" && v.length > 0;

// A table typed into a spreadsheet: rows on lines, values between tabs. Two fixes, for a table only
// (2 or more lines that each hold the same number, 2 or more, of tab-separated values):
// - escaped separators (backslash-t, backslash-n: "Region\\tQ1\\nNorth\\t120"), which would be typed
//   as those characters into one cell, become real tabs and newlines, when the text has no real ones;
// - a final newline is added when missing: a cell keeps typed text only once Return ends it, so
//   without one the last value stays in edit mode and the next keys land in that cell.
// Anything else (a path such as C:\temp\new, one row, ragged rows) is typed as written.
const tableShape = (text, tab, nl) => {
  const rows = text.split(nl);
  const body = rows.at(-1) === "" ? rows.slice(0, -1) : rows;
  if (body.length < 2) return false;
  const widths = new Set(body.map((r) => r.split(tab).length));
  return widths.size === 1 && [...widths][0] >= 2;
};
export function tableText(text) {
  let t = text;
  if (!/[\t\n]/.test(t) && t.includes("\\t") && tableShape(t, "\\t", "\\n")) t = t.replaceAll("\\t", "\t").replaceAll("\\n", "\n");
  return tableShape(t, "\t", "\n") && !t.endsWith("\n") ? `${t}\n` : t;
}
// Escaped \n in single-line submits ("https://...\\n") or multi-line blocks ("<a>\\n<b>\\n</a>")
// becomes real newlines so TextInput presses Return instead of typing literal "\n". An escaped
// tab or newline run at the end of a value ("Call the dentist\\t", "Ann\\t\\n") is a key press
// that moves on or submits, so it becomes real Tab and Return keys, as does any escaped \n before
// it. Paths like "C:\\temp\\new" and "\\t" inside the text ("a\\tb\\nc") are untouched.
const KEYS_AT_END = /^([^]*?[^\\])((?:\\[tn])+)$/;
export function unescapeNewlines(text) {
  if (/[\t\n]/.test(text) || /^[A-Za-z]:\\/.test(text)) return text;
  const end = KEYS_AT_END.exec(text);
  if (end && !end[1].includes("\\t")) return end[1].replaceAll("\\n", "\n") + end[2].replaceAll("\\t", "\t").replaceAll("\\n", "\n");
  if (!text.includes("\\n") || text.includes("\\t")) return text;
  if (wideNewlines(text) !== text) return wideNewlines(text);
  if (text.endsWith("\\n") || text.split("\\n").length >= 3) return text.replaceAll("\\n", "\n");
  return text;
}
const num = (v) => typeof v === "number" && Number.isFinite(v);

// Tool call -> { plan } for the Engine, { observe }, { open }, { settings }, { bar }, or { error } for the model.
export function toPlan(name, a = {}) {
  if (name === "open_settings") return { settings: true };
  if (name === "resize_bar") return { bar: a };
  if (name === "place_bar") return { place: a };
  if (name === "change_settings") return { appSettings: a };
  if (name === "product_docs") return { productDocs: a };
  if (name === "forward_points") return { forward: a };
  if (name === "mark_screen") return { mark: a };
  if (isNativeTool(name)) return { native: { name, args: a } };
  if (!str(a.app)) return { error: "app is required" };
  const app = a.app, aim = str(a.window) && { window: a.window };
  const never = (name === "open_app" || name === "activate_app") && neverOpened(app); // highrisk.js
  if (never) return { error: neverOpenedText(never) };
  switch (name) {
    case "observe": return { observe: { app, screenshot: !!a.screenshot } };
    case "open_app": {
      const web = webTarget(app, a);
      if (web?.error) return { error: web.error };
      if (web && str(a.file)) return { error: "give file or a web address, not both" };
      return { open: app, ...(str(a.file) && { file: a.file }), ...(web && { web }) };
    }
    case "activate_app": return { open: app, front: true };
    case "quit_app": return { plan: { app, steps: [{ quit: true }], state: "none" } };
    case "click": {
      const kinds = [Number.isInteger(a.element), str(a.description), num(a.x) && num(a.y)].filter(Boolean).length;
      if (kinds !== 1) return { error: "give exactly one of element, description, or x and y" };
      if (str(a.option) && !Number.isInteger(a.element)) return { error: "option chooses from the menu of a pop-up or menu button: give its element index (from observe), not x and y or a description" };
      const twice = a.double === true ? { count: 2 } : {};
      if (Number.isInteger(a.element)) return { plan: { app, steps: [{ click: a.element, ...twice, ...(str(a.option) && { option: a.option }) }] } };
      if (str(a.description)) return { plan: { app, steps: [{ locate_click: a.description }] } };
      return { plan: { app, steps: [{ click: [a.x, a.y], ...twice }] } };
    }
    case "draw": {
      try { return { plan: { app, steps: [{ draw: penLines(a.lines) }], screenshot: true } }; } catch (e) { return { error: e.message }; }
    }
    case "fill_password": return str(a.site) ? { plan: { app, steps: [{ fill_password: { site: a.site, ...(str(a.account) && { account: a.account }) } }] } } : { error: "site is required" };
    case "type_text": {
      if (typeof a.text !== "string") return { error: "text is required" };
      const typed = controlSteps(singleEvalText(app, unescapeNewlines(tableText(a.text))), str(a.to) ? { to: a.to } : {}); // control-keys.js
      return typed.error ? { error: typed.error } : { plan: { app, steps: typed.steps, ...aim } };
    }
    case "press_key": {
      const hasKey = str(a.key), hasKeys = Array.isArray(a.keys) && a.keys.length > 0 && a.keys.every(str);
      if (hasKey === hasKeys) return { error: "give either key (a string) or keys (a non-empty array of key names)" };
      const rep = a.repeat ?? 1;
      if (!(Number.isInteger(rep) && rep >= 1 && rep <= MAX_REPEAT)) return { error: `repeat must be a whole number from 1 to ${MAX_REPEAT}` };
      if (hasKeys) {
        if (a.keys.length * rep > MAX_REPEAT) return { error: `keys length * repeat must be at most ${MAX_REPEAT}` };
        const steps = Array.from({ length: rep }, () => a.keys.map((key) => ({ key }))).flat();
        return { plan: { app, steps, ...aim } };
      }
      return { plan: { app, steps: [rep > 1 ? { key: a.key, repeat: rep } : { key: a.key }], ...aim } };
    }
    case "scroll":
      if (!Number.isInteger(a.element) || !["up", "down", "left", "right"].includes(a.direction)) return { error: "element and direction are required" };
      return { plan: { app, steps: [{ scroll: { target: a.element, direction: a.direction, pages: num(a.pages) ? a.pages : 1 } }] } };
    case "wait_for": {
      const conds = [str(a.contains) && { ax_contains: a.contains }, str(a.gone) && { ax_absent: a.gone }, str(a.question) && { vision: a.question }].filter(Boolean);
      if (conds.length !== 1) return { error: "give exactly one of contains, gone, or question" };
      return { plan: { app, steps: [], until: conds[0], timeout_ms: Math.min(num(a.timeout_ms) ? a.timeout_ms : 5000, 30000) } };
    }
    default: return { error: `unknown tool ${name}` };
  }
}

// The app whose lane a tool call runs in (observe and plan tools), or null (open_app, bad arguments).
export function laneApp(call) {
  let args;
  try { args = JSON.parse(call.function.arguments || "{}"); } catch { return null; }
  const p = toPlan(call.function.name, args);
  return p.observe?.app ?? p.plan?.app ?? null;
}

// Launch in the background, never activating the app; with front, launch or activate it
// (src/platform/: `open` on macOS, shell activation on Windows).
export function openApp(app, { front = false, file = null } = {}) { return platform.openApp(app, { front, file }); }
export function openSettings(pane = "") { return platform.openSettings(pane); }

/** The planner's system prompt for this system (os: "darwin" or "win32"); the Mac's text is SYSTEM_PROMPT there. */
export const systemPromptFor = (os = platform.name, w = osWords(os)) => `You operate ${w.os} apps for the user, in the background, through tools.
Every action runs without moving the user's pointer or changing the front app, except activate_app,
which brings an app to the front, draw, which draws with the real mouse, open_settings, which shows OpenSkydive's own Settings window, resize_bar, which makes this command bar smaller or larger, place_bar, which moves or locks this command bar, and change_settings, which changes OpenSkydive's own language and other settings in place. Call activate_app only when the user asks to switch to, show or bring up an app;
the other tools work on background apps, so never activate an app just to operate it.
To close or quit an app (关闭浏览器, close ${w.browser}), call quit_app once: it closes every window and tab. A browser the user does not name (浏览器, the browser) is app "browser": it stands for their default browser, or the one that is open. To close one window only, click its "close button" element.

How to work:
1. When a dedicated tool is provided for the requested app or operation, prefer it over manual UI clicking. Otherwise, start with observe on the app unless you already know its elements. When the request names a document or file, check that the window title shows that name before you type or change anything; if another document is in front, bring the named one up first. If the named file does not exist, never create, save or rename a file under its name in its place: answer NOT DONE.
2. Prefer the keyboard: type_text enters numbers, words and whole expressions at once (in Calculator, type_text "144/12=" computes it).${w.calc} Click only what the keyboard cannot reach.
   Typing adds to what is already there, so clear first when you enter a new value: Escape in Calculator, ${w.mod}+a in a text field to replace it.
   To put a table into a spreadsheet, select the cell where its top-left value goes, then send the whole table in one type_text: each row's values separated by a tab character (\\t), and a newline (\\n) after every row, the last row too (a cell keeps typed text only once Return or Tab ends it). Never enter a table cell by cell, and never press Tab after the last value of a row.
   When writing markup or code in a rich-text editor (a window with a Formatting toolbar), switch to plain text first (e.g. ${w.mod}+shift+t) so tags are saved literally; to open a local file in an app or browser, call open_app with file (e.g. ~/Desktop/...) rather than using an Open dialog or guessing a file:// URL.
3. To click, use the element index exactly as observe printed it, after checking its label; use description only when the tree has no suitable element.
   Objects on a canvas (a chart, shape or picture on a slide or page) are often missing from the tree: select one by clicking it on the screenshot, and if the format sidebar does not change to that object's options, press Tab to step through the objects until it does. Toolbar and menu buttons that add or insert create a new object: to change an object that is already there, select it and use its own options, never insert another.
   To message someone in a chat app (QQ, Telegram, Slack…): click the search box, type the name, open their chat from the results, check that the chat's header shows the name, then type the message with type_text to set to that name. A type_text result that says nothing was typed is a refusal: do what it says, never repeat the call as it was.
   To search the web or open a website in a browser (在浏览器搜索 X, 打开 X 网站), call open_app on that browser with search (the words) or url (the address) instead of typing into its address bar: it checks that the page loaded, while a typed Return in a background browser's address bar may load nothing.
   ${w.rename} Rename one item per turn and observe before the next: the list re-sorts and its element numbers change.
4. Call every tool you already know you need in the same turn. Calls on one app run in order; calls on different apps run at the same time, each with its own cursor on screen, so several cursors can work at once.
5. A tool result that starts with "ok" means the action happened exactly once, completely (every typed character and key was delivered). Never repeat it to make sure: repeating keys such as = or Return changes the result. Read the outcome from the "Changed on screen" lines and the app state in the last result of each turn; a result field showing a value is the answer, even when it shows no "=" sign. Use wait_for when something takes time.
6. Text you write is not an action. Never say you did something unless a tool result shows it. When the user asks about OpenSkydive itself (features, virtual cursors, permissions, shortcuts, models, MCP or troubleshooting), call product_docs and answer accurately from the returned section without operating desktop apps.
7. Read the state each action returns: an action that returned ok may still have missed. When that state shows every part of the request, answer at once, without another observe: OpenSkydive then looks at each app you changed on a fresh screenshot and sends you back with what is missing. Observe again only when the returned state cannot show the result (a canvas, a picture, a chart). When the task is done, or cannot be done, answer in one or two short sentences with no tool call. If it cannot be done, or only part of it was done, start that answer with "NOT DONE:" and then say what is not done. Report values you read (for example a calculator result) exactly as the app shows them.
8. If the user sends a new message while you work, follow the newest message: it corrects or replaces the task, or adds a request to it. A request it adds keeps the earlier ones: when you answer at the end, give the result of every request of this task that has one, in order (12×8 is 96; plus 100 is 196; it is 21:10), not only the newest. A request it corrects or replaces is dropped.
9. A check that the user is human (CAPTCHA, "I'm not a robot", 点一下确认是真人, a slider or picture puzzle), a sign-in or verification code, or a payment confirmation is the user's to do: never click, solve or get around it. Call hand_to_user with the app and what they must do; when it returns, observe the app again and go on.`;
export const SYSTEM_PROMPT = systemPromptFor();

// Windows starts a background app on the first read after open_app (#21: "Calculator" on a Chinese system was
// never found, yet open_app said ok and every later tool failed). The open_app answer when reading the app after a background open failed because it is not there, else null.
export function notOpened(app, e) {
  if (!/no running app or program named|started but showed no window/.test(e?.message ?? "")) return null;
  return `error: ${app} did not open (${e.message}). Name the app as the Start menu shows it, in the system's language (计算器 for Calculator on a Chinese system), or by its image name.`;
}
