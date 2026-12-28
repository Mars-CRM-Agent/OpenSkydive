// "Go to the Downloads folder" is done when the file manager's front window is at the system's Downloads folder,
// not when a window is titled 下载 (#256). On a Windows 11 PC the run observed Explorer once, saw a window titled 下载,
// and answered 「已打开文件资源管理器并进入“下载”文件夹。」; no check followed: nothing was changed (verify.js),
// "进入" is no change word (idle.js) and the run was not a live one (ACT_FIRST). Any folder can carry that title.
// So when the request ends by going to a known folder (folderAsked), an answer is held against the path of the
// file manager's front window (folder-probe.js), never against its title or another window of the app:
//   - match: the answer stands, with no model call;
//   - mismatch (another folder, or no window): the run goes back with both paths, at most MAX_PUSHES times; still
//     wrong, the paths go to the verdict (judge.js) as a fact read by code, so the end reason is the judge's;
//   - unknown (the path cannot be read): never a pass. The run goes back once to make sure of the location; the
//     answer after that stands, so a broken probe costs one turn, not a loop;
//   - unavailable (macOS only: neither Accessibility nor an Automation grant for Finder can read it): no check, the
//     answer stands as before this check. Most Macs never grant OpenSkydive Automation of Finder, and pushing them
//     on every such request would cost a turn each time.
import { probeFolder } from "./folder-probe.js";

export const MAX_PUSHES = 2;

// Known folders by the words for them (English, Simplified and Traditional Chinese) -> folder-probe.js KNOWN keys.
const NAMES = [
  ["downloads", String.raw`下载|下載|downloads?`],
  ["documents", String.raw`文稿|文档|文檔|documents?`],
  ["desktop", String.raw`桌面|desktop`],
  ["pictures", String.raw`图片|圖片|pictures?|photos folder`],
  ["music", String.raw`音乐|音樂|music`],
  ["videos", String.raw`视频|影片|movies|videos?`],
  ["home", String.raw`主文件夹|个人文件夹|主資料夾|個人資料夾|home folder|home directory`],
];
const VERB = String.raw`进入|进到|打开|切到|切换到|转到|跳到|前往|回到|定位到|進入|打開|切換到|轉到|go\s+(?:in)?to|go\s+into|open(?:\s+up)?|navigate\s+to|switch\s+to|browse\s+to|change\s+to|show(?:\s+me)?`;
const NOUN = String.raw`文件夹|目录|資料夾|目錄|folder|directory`;
const MANAGER = /访达|訪達|finder|资源管理器|資源管理器|檔案總管|file explorer|explorer/i;
const SPLIT = /[，,。;；！!？?\n]|\.(?=\s|$)|然后|然後|并且|並且|接着|\b(?:and(?:\s+then)?|then)\b/i;
const TAIL = /^(?:里|裡|中|里面|裡面|吧|一下|呀|啊|please|for me)?$/i;
const FILE_MANAGERS = /^(finder|访达|explorer|explorer\.exe|file explorer|windows explorer|文件资源管理器|资源管理器)$/i;

const clauseOf = (text) => String(text ?? "").split(SPLIT).map((s) => s.trim()).filter(Boolean).at(-1) ?? "";

/**
 * The known folder the words end by going to ("打开访达，进入下载文件夹。" -> "downloads"), or null.
 * Only the last clause counts, and it must end at the folder: "进入下载文件夹，打开 report.pdf" and "打开桌面上的文件"
 * end elsewhere. Without a folder word ("文件夹", "folder") the words, or the run (manager), must name the file manager.
 */
export function folderAsked(said = [], manager = false) {
  const words = [].concat(said).filter((s) => typeof s === "string");
  const clause = clauseOf(words.at(-1));
  for (const [key, name] of NAMES) {
    const m = new RegExp(String.raw`^(?:请|請|帮我|幫我|please\s+)?\s*(?:${VERB})\s*(?:到|to\s+)?\s*(?:我的|the\s+|my\s+)?(?:${name})\s*(${NOUN})?\s*(.*)$`, "i").exec(clause);
    if (!m || !TAIL.test(m[2].trim())) continue;
    if (m[1] || manager || MANAGER.test(words.join("\n"))) return key;
  }
  return null;
}

/** Does the run's map of opened apps (Verifier.opened) hold a file manager? */
export const openedManager = (opened) => [...(opened?.keys?.() ?? [])].some((k) => FILE_MANAGERS.test(k));

const norm = (p, os) => { const s = String(p ?? "").replace(/[\\/]+$/, ""); return os === "win32" ? s.toLowerCase() : s; };
const managerName = (os) => (os === "win32" ? "File Explorer" : "Finder");

/** Compare a probe with the wanted folder: "match" | "mismatch" | "none" | "unknown" | "unavailable". Tabs that disagree
 * are unknown; "unavailable" is a macOS probe that had no way to read Finder (folder-probe.js). */
export function compare(probe, os = process.platform) {
  if (probe?.unavailable) return "unavailable";
  if (!probe?.want) return "unknown";
  if (!probe.front.length) return "none";
  const hits = probe.front.map((p) => norm(p, os) === norm(probe.want, os));
  if (hits.every(Boolean)) return "match";
  return hits.some(Boolean) ? "unknown" : "mismatch";
}

export const WRONG_PUSH = (fm, front, want) => `The front ${fm} window is ${front ? `at "${front}"` : "not open"}, not at the folder the user asked for ("${want}"). ` +
  `A window title does not show where a window is: another folder can have the same name. Go to "${want}" in the front ${fm} window ` +
  "(type that path into its address bar or Go to Folder if you need to), observe it, and answer only when it shows that folder.";
// want: the folder's path, or its English name when even that could not be read.
export const UNKNOWN_PUSH = (fm, want) => `Where the front ${fm} window is could not be read, and its title does not show it: another folder can have the same name. ` +
  `Make sure the front ${fm} window is at the system's ${want} folder (type its path into the address bar or Go to Folder if you are not sure), then answer.`;
const LABEL = { downloads: "Downloads", documents: "Documents", desktop: "Desktop", pictures: "Pictures", music: "Music", videos: "Videos", home: "home" };
export const FACT = (fm, front, want) => `Read by code from the system, not from a title: the front ${fm} window is ${front ? `at "${front}"` : "not open"}; ` +
  `the folder the request names is "${want}". The request is done only if these are the same folder.`;

export class FolderCheck {
  // probe(key) -> folder-probe.js result; os: the platform whose file manager is read.
  constructor({ os = process.platform, probe = (key) => probeFolder(key, { os }) } = {}) {
    Object.assign(this, { os, probe, pushes: 0, unknownAsked: false, judged: false });
  }

  // said: the user's words; opened: Verifier.opened; emit: the run's event sink, or null.
  // Returns {push}, {fact: {app, state}} for the verdict, or null to let the answer stand.
  async review(said, opened, emit) {
    const key = folderAsked(said, openedManager(opened));
    if (!key) return null;
    const t0 = Date.now(), probe = await this.probe(key), state = compare(probe, this.os), fm = managerName(this.os);
    emit?.({ type: "folder_check", folder: key, state, via: probe?.via ?? null, front: probe?.front ?? null, want: probe?.want ?? null, ms: Date.now() - t0 });
    // match, or no way to read Finder on macOS: the answer stands as it did before this check (no push, no model call).
    if (state === "match" || state === "unavailable") return null;
    if (state === "unknown") {
      if (this.unknownAsked) return null;
      this.unknownAsked = true;
      return { push: UNKNOWN_PUSH(fm, probe?.want ? `"${probe.want}"` : LABEL[key]) };
    }
    const front = probe.front[0] ?? "";
    if (this.pushes < MAX_PUSHES) { this.pushes++; return { push: WRONG_PUSH(fm, front, probe.want) }; }
    if (this.judged) return null;
    this.judged = true;
    return { fact: { app: `${fm} location`, state: FACT(fm, front, probe.want) } };
  }
}
