// Two questions the app list alone cannot answer: does the system know an app the list does not hold (one outside
// the usual folders, a Windows program found by its name), and is a name a well-known website rather than an app.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { norm } from "./resolve.js";

const done = (file, args) => new Promise((ok) => execFile(file, args, { timeout: 3000, windowsHide: true }, (e, out) => ok(!e && String(out))));
const ID = /^[\w-]+(?:\.[\w-]+)+$/;

/** Whether the system can open `id` although the list has no such app. */
export async function systemHas(id, os = process.platform, run = done) {
  const s = String(id ?? "").trim();
  if (/^[~/]|^[a-z]:[\\/]/i.test(s)) return existsSync(s.replace(/^~/, homedir()));
  if (os === "win32") return /^[a-z][\w-]+:$/i.test(s) || /!/.test(s) || !!(await run("where.exe", [/\.exe$/i.test(s) ? s : `${s}.exe`]));
  // Spotlight knows bundles in any folder; nothing is opened.
  return !!(await run("/usr/bin/mdfind", ["-count", ID.test(s) ? `kMDItemCFBundleIdentifier == "${s}"c` : `kMDItemContentType == "com.apple.application-bundle" && kMDItemFSName == "${s.replace(/["\\]/g, "")}.app"c`]).then((n) => n && Number(n) > 0));
}

const SITES = {
  "youtube.com": ["youtube", "油管"], "bilibili.com": ["bilibili", "哔哩哔哩", "b站", "嗶哩嗶哩"], "douyin.com": ["抖音"], "tiktok.com": ["tiktok"], "kuaishou.com": ["快手"],
  "xiaohongshu.com": ["小红书", "小紅書"], "zhihu.com": ["知乎"], "weibo.com": ["微博"], "baidu.com": ["百度"], "taobao.com": ["淘宝", "淘寶"], "tmall.com": ["天猫"], "jd.com": ["京东"],
  "pinduoduo.com": ["拼多多"], "temu.com": ["temu"], "shopee.com": ["shopee", "虾皮"], "lazada.com": ["lazada"], "amazon.com": ["amazon", "亚马逊"], "google.com": ["google", "谷歌", "gmail"],
  "x.com": ["twitter", "推特", "x"], "twitter.com": ["twitter", "推特"], "facebook.com": ["facebook", "脸书"], "instagram.com": ["instagram", "ins"], "chatgpt.com": ["chatgpt"], "openai.com": ["openai", "chatgpt"],
  "wikipedia.org": ["wikipedia", "维基百科"], "netflix.com": ["netflix", "奈飞"], "douban.com": ["豆瓣"], "ctrip.com": ["携程"], "12306.cn": ["12306"], "meituan.com": ["美团"], "doubao.com": ["豆包"], "music.163.com": ["网易云音乐", "网易云"],
};
/** Whether `host` is the website the name says: a known one, or a plain name that is the address itself (github: github.com). */
export function siteOf(name, host) {
  const n = norm(name), h = String(host ?? "").toLowerCase().replace(/^www\./, "");
  if (!n || !h) return false;
  if (Object.entries(SITES).some(([d, names]) => (h === d || h.endsWith(`.${d}`)) && names.some((x) => norm(x) === n))) return true;
  const labels = h.split(".");
  return /^[a-z0-9]{3,}$/.test(n) && labels.length === 2 && labels[0].replace(/-/g, "") === n;
}
export const isSiteName = (name) => { const n = norm(name); return Object.values(SITES).some((l) => l.some((x) => norm(x) === n)); };
