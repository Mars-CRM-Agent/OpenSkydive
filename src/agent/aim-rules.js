// The checks before a tool call of a run the user started (aim.js): refuse(aim, name, args) answers why the call is
// not made, with the real app to use instead, or null. They hold for calls only a wrong guess makes: an app that is
// not here, another app than the one the user named, a website nobody asked for, putting an app out of sight, full
// screen of another app (by key or by its button), the command bar resized when the user meant a window.
import { isGenericBrowser } from "./browser.js";
import { webTarget } from "./weblink.js";
import { appsIn, describeApp, nearest, sameApp } from "../apps/resolve.js";
import { LEAVE_FULL, aboutPage, asksAway, asksQuit, isCorrection, isDismissal, namesBar, onlyAsksScreen, onlyText, saysWeb, wantsBigger } from "../apps/words.js";
import { isAwayKey, isFullKey, isZoomKey } from "../apps/undo.js";
import { siteOf } from "../apps/known.js";
import { calcPrecedenceRefusal } from "./calc.js";
import { appKey } from "./appkey.js";

// Names that stand for a thing inside an app, not for an app: Finder, Settings or a document app may open it.
const THING = /设置|設定|偏好|文件|文档|文檔|表格|幻灯片|演示|照片|图片|视频|影片|歌|音乐|目录|下载|桌面|网络|蓝牙|\b(?:settings?|preferences|files?|folders?|documents?|sheets?|slides?|photos?|videos?|songs?|music|downloads?|wi-?fi|bluetooth)\b|\.\w{2,5}$/i;
const list = (l) => l.map(describeApp).join(", ");
const ACTS = /^(?:click|type_text|fill_password|press_key|open_app|activate_app|quit_app|place_bar|resize_bar|drag)$/;
const keysOf = (a) => (Array.isArray(a?.keys) ? a.keys : a?.key ? [a.key] : []);
const mentioned = (aim, app) => appsIn(aim.said, [{ ...app, running: true }]).length > 0;

function unknownApp(aim, id) {
  const near = nearest(id, aim.list, { os: aim.os, memory: aim.memory }), r = aim.request;
  const real = r?.app ? [r.app] : r?.ask ?? near;
  return real.length ? `no app here is "${id}". The real ${real.length > 1 ? "apps closest to it are" : "one is"} ${list(real)}: call again with that id, never with a made-up one`
    : `no app here is "${id}" and none is close to it. Tell the user it was not found; do not try other ids and do not open a website instead`;
}

function wrongTarget(aim, app) {
  const r = aim.request;
  if (!r || saysWeb(aim.said) || mentioned(aim, app)) return null;
  if (r.app) {
    if (sameApp(r.app, app)) return null;
    if (!r.only && (aim.shown || aim.refused.has("target"))) return null; // a longer task may need other apps
    aim.refused.add("target");
    return `the user asked for "${r.name}", which is ${describeApp(r.app)}, not ${app.name}. Call again with app "${r.app.id}"`;
  }
  if (r.ask) {
    if (r.ask.some((a) => sameApp(a, app)) && !r.only) return null;
    if (!r.only && aim.refused.has("target")) return null;
    aim.refused.add("target");
    return `"${r.name}" may be ${list(r.ask)}. Ask the user one short question with these names, then stop; open nothing yet`;
  }
  if (r.none && !r.browser && !THING.test(r.name) && r.only) return `no app here is called "${r.name}", and ${app.name} is not it. Tell the user "${r.name}" was not found${r.near?.length ? ` and ask whether they mean ${r.near.map((a) => a.name).join(" or ")}` : ""}; open nothing else`;
  return null;
}

function strayWeb(aim, args) {
  const r = aim.request;
  if (!r || saysWeb(aim.said)) return null;
  if (r.app && r.only && !isGenericBrowser(r.name) && r.how !== "the default browser") return `the user asked for the app "${r.name}", which is ${describeApp(r.app)}, not for a website. Call activate_app or open_app with app "${r.app.id}"`;
  if (!r.none || !args.url) return null;
  const host = webTarget(args.app, { url: args.url })?.host;
  return siteOf(r.name, host) ? null : `nobody gave the address ${args.url}, and "${r.name}" is no app here. Tell the user it was not found; do not guess a website`;
}

// "放大一点" is the window, "把字放大" the page. A full screen key is a toggle: on a full window it does the opposite.
async function wrongSize(aim, app, keys) {
  if (!wantsBigger(aim.said) || LEAVE_FULL.test(aim.said) && !isCorrection(aim.said)) return null;
  const full = keys.some((k) => isFullKey(k, aim.os)), name = aim.tell(app).name;
  if (!full && (aboutPage(aim.said) || !keys.some((k) => isZoomKey(k, aim.os)))) return null;
  const now = await Promise.resolve(aim.full(app)).catch(() => null);
  if (full) return now?.full ? `${name} is already full screen, and this key would take it out. If the user wants it larger still, zoom the page with ${aim.os === "win32" ? "ctrl+=" : "cmd+="}` : null;
  return now?.fills === false ? `"放大" is about the window here, not the page in it. Make the window of ${name} fill the screen: press_key ${aim.os === "win32" ? "F11 in a browser, else win+up" : "ctrl+cmd+f"} on app "${aim.tell(app).id}"` : null;
}

// The buttons of a window's own frame, as the helpers print them: a role on macOS, a name in the display language on
// Windows. A player's "全屏" button on a page is neither.
const WINDOW_BUTTON = /^(?:(?:full screen|zoom) button\b|button (?:最大化|放到最大|Maximi[sz]e)(?:,|$))/i, BUTTON_WORDS = /(?:zoom|green|maximi[sz]e) button|最大化|绿色按钮/i, TITLE_PX = 40;
function onWindowButton(aim, args) {
  if (!Number.isInteger(args.element)) return BUTTON_WORDS.test(args.description ?? "") || (aim.refused.has("window button") && args.y <= TITLE_PX);
  const dumps = aim.run.rt?.engine?.x?.dumps, line = String(dumps?.get(args.app) ?? "").split("\n").find((l) => l.trimStart().startsWith(`${args.element} `));
  return !!line && WINDOW_BUTTON.test(line.trimStart().slice(String(args.element).length + 1));
}

// "把蓝鲸记账本全屏" with no such app: with the keys refused, the planner clicks the full screen button of another app's
// window (Mars-Live, 2026-12-27), and again after one refusal. That button is never the one meant. Any other click is
// refused once: the words may be about something shown inside that app.
function otherWindow(aim, app, args) {
  const r = aim.request;
  if (r?.verb !== "window" || r.browser || r.unread || sameApp(r.app, app) || mentioned(aim, app)) return null;
  const button = onWindowButton(aim, args);
  if (!button && aim.refused.has("click")) return null;
  aim.refused.add("click"); if (button) aim.refused.add("window button");
  if (r.app) return `the user asked for the window of ${describeApp(r.app)}, not of ${app.name}. Work on app "${r.app.id}"`;
  const near = r.ask?.length ? r.ask : r.near ?? [];
  return `no app here is called "${r.name}", and the window of ${app.name} is not it. ${near.length ? `Ask the user one short question: do they mean ${near.map((a) => a.name).join(" or ")}?` : `Tell the user "${r.name}" was not found`}, and leave this window as it is${button ? "" : `. Only if "${r.name}" is something shown inside ${app.name} now, click again`}`;
}

// A window row of a document app (native winrows.js, DocWindows) whose document the user did not name, while they named
// another of its windows: a task that had waited for Word chose the row of the window input went to, the document the
// task before it had just finished, wrote and undid there, then retyped that document's text and left a literal "\n"
// in it (scheduling bench three-in-one, Windows, 2026-12-30). Refused once per window; the words of every instruction
// of the run count, so a run asked for two documents may choose either.
const ROW = /^\s*(\d+) standard window (.+?), Help: (?:the window of|another window of) /gm;
const docName = (title) => title.replace(/\s+[-–—]\s+[^-–—]+$/, "").replace(/\.\w{2,5}$/, "").trim().toLowerCase();
function wrongDocument(aim, args) {
  if (!Number.isInteger(args.element)) return null;
  const rows = [...String(aim.run.rt?.engine?.x?.dumps?.get(args.app) ?? "").matchAll(ROW)].map((m) => ({ i: Number(m[1]), title: m[2], doc: docName(m[2]) }));
  const hit = rows.find((r) => r.i === args.element);
  if (!hit || aim.refused.has(`doc:${hit.title}`)) return null;
  const words = [].concat(aim.run.said ?? aim.said).join("\n").toLowerCase();
  const named = rows.filter((r) => r.doc.length > 1 && words.includes(r.doc));
  if (!named.length || named.some((r) => r.doc === hit.doc)) return null;
  aim.refused.add(`doc:${hit.title}`);
  return `element ${hit.i} is the window "${hit.title}", which the user did not name. Click the row of the document the user named: ${named.map((r) => `${r.i} "${r.title}"`).join(", ")}`;
}

// Typing or keys into an app no instruction of the run names, while the user named the app to work in: a task asked
// to open a missing file in Script Editor gave up there, pressed cmd+n in TextEdit and typed its text, which went into
// the document another task had just finished (scheduling bench one-fails, macOS, 2026-12-31). The run says what it
// could not do instead; it never writes somewhere the user did not ask.
// One app under two entries is still the one named: "记事本" resolved to Notepad's packaged entry while the run typed
// into "Notepad.exe", and the typing was refused (Windows voice take, 2026-12-31); appKey gives both one key.
const keysOf2 = (a) => [a?.id, a?.name, a?.open, a?.image, a?.path].filter(Boolean).map(appKey).filter(Boolean);
const oneApp = (a, b) => sameApp(a, b) || keysOf2(a).some((k) => keysOf2(b).includes(k));
function otherAppInput(aim, app) {
  const r = aim.request;
  if (!r?.app || oneApp(r.app, app) || saysWeb(aim.said)) return null;
  if (appsIn([].concat(aim.run?.said ?? aim.said).join("\n"), [{ ...app, running: true }]).length) return null;
  return `the user asked to work in ${describeApp(r.app)}, and ${app.name} is not named in what they said. Do not type or press keys there; if the task cannot be done in ${r.app.name}, say so`;
}

// Every refusal that has the planner speak to the user asks for the language of what the user said: the refusals are
// English, and a planner that copies one answered a Chinese sentence in English (Windows, 2026-12-28).
const SPEAKS = /\b(?:tell|ask) the user\b|\banswer with\b/i, IN_THEIR_LANGUAGE = "Answer in the language of the user's sentence";

/** A look at another app than the one the user named (observe): read in the background, never raised (stage.js), so a
 *  wrong guess for an app that is not here does not cover the user's window. Acting on an app is raised as before. */
export function readBehind(aim, name, args) {
  const r = aim.request, id = args?.app;
  if (name !== "observe" || !r?.name || typeof id !== "string" || !id.trim()) return false;
  const app = isGenericBrowser(id) ? null : aim.entry(id);
  if (!app) return !(r.browser && isGenericBrowser(id));
  return !(r.app && sameApp(r.app, app)) && !mentioned(aim, app);
}

export async function refuse(aim, name, args, deps) {
  const no = await why(aim, name, args, deps);
  return no && SPEAKS.test(no) ? `${no.replace(/[.;:\s]+$/, "")}. ${IN_THEIR_LANGUAGE}` : no;
}

async function why(aim, name, args, { known }) {
  const id = args?.app, generic = isGenericBrowser(id), app = id && !generic ? aim.entry(id) : null;
  if (isDismissal(aim.said) && name !== "observe") return "these words only send the command bar away. Do nothing to any app or to the bar: answer with one short word";
  if (ACTS.test(name) && onlyAsksScreen(aim.said)) return "the user only asks what is on the screen: change nothing. Answer from what you see now, and observe if you need to see more";
  if (name === "resize_bar") {
    const f = aim.focus, again = aim.memory.changes.at(-1)?.kind === "bar" && !isCorrection(aim.said);
    if (!f || namesBar(aim.said) || again || (onlyText(aim.said) && !aim.memory.lastApp)) return null;
    return `the user did not name the command bar, so they mean ${aim.tell(f).name} (${aim.tell(f).id}). ${onlyText(aim.said) ? "Zoom its page" : "Make its window fill the screen"} with press_key on that app; do not touch the command bar`;
  }
  if (id && !generic && !app && !(await known(id))) return unknownApp(aim, id);
  if (name === "open_app" && (args.url || args.search)) return strayWeb(aim, args);
  if ((name === "open_app" && !args.file) || name === "activate_app") return app ? wrongTarget(aim, app) : null;
  if (name === "quit_app" && LEAVE_FULL.test(aim.said) && !asksQuit(aim.said)) return `the user asked to leave full screen, not to quit ${app?.name ?? id}. Take its window out of full screen with press_key ${aim.os === "win32" ? "F11" : "ctrl+cmd+f"} if it still is`;
  if (name === "click" && app) return otherWindow(aim, app, args) ?? wrongDocument(aim, args);
  if (name === "type_text" && aim.os === "win32" && typeof args?.text === "string") {
    const c = await calcPrecedenceRefusal(aim, app, id, args.text);
    if (c) return c;
  }
  if ((name === "type_text" || name === "press_key") && app) { const other = otherAppInput(aim, app); if (other) return other; }
  if (name !== "press_key" || !app) return null;
  const keys = keysOf(args);
  if (keys.some((k) => isAwayKey(k, aim.os)) && !asksAway(aim.said)) return `the user did not ask to hide or minimize ${app.name}. "退下" or "go away" is said to the command bar only`;
  if (keys.some((k) => isFullKey(k, aim.os))) {
    const r = aim.request;
    if (r?.verb === "window" && !r.app && !r.browser && !mentioned(aim, app)) return `"${r.name}" names an app, and ${app.name} is not it. ${r.ask ?? r.near?.length ? `Ask the user one short question: do they mean ${(r.ask?.length ? r.ask : r.near).map((a) => a.name).join(" or ")}?` : "Tell the user it was not found"}; make nothing else full screen`;
    const named = r?.app, want = named ?? aim.focus;
    if (want && !sameApp(want, app) && !mentioned(aim, app) && (named || !aim.refused.has("full"))) aim.refused.add("full"); else return wrongSize(aim, app, keys);
    return `full screen is for ${aim.tell(want).name} (${aim.tell(want).id}), the app the user means, not for ${app.name}. Call press_key again with app "${aim.tell(want).id}"`;
  }
  return wrongSize(aim, app, keys);
}
