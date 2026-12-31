// Full duplex hears every take twice, in the brain and in the judge (voice-duplex.js). When the two disagree about the
// site to open, the name was not heard clearly: "打开 term 后台" was "Turn", "Terran" or "Chrome" to the judge while the
// brain went to seller.temu.com, a Shopee page or a made-up address (test PC, 2027-01-01). Then nothing is opened and
// the brain asks. Asking the brain itself to notice did not work: 0 of 10 takes.
// Only a single Latin word is compared. A Chinese name does not spell its address, and a known site may have others.
import { isSiteName, siteOf } from "../apps/known.js";
import { webTarget } from "./weblink.js";

const OPEN = /^(?:请|請|帮我|幫我|麻烦你?|麻煩你?|please\s+|can you\s+)*(?:在浏览器(?:里|中)?|在瀏覽器(?:裡|中)?)?(?:打开|打開|进入|進入|访问|訪問|open(?:\s+up)?\s|go\s+to\s|visit\s)\s*(?:the\s+)?([^，,。.!！?？]+)/i;
const TAIL = /\s*(?:的|商家|卖家|賣家|管理|后台|後台|官网|官網|网站|網站|网页|網頁|首页|首頁|主页|主頁|中心|登录页?|登錄頁?|in (?:the |my )?browser|website|site|page|home ?page|admin|dashboard|back ?end|backstage)\s*$/i;

/** The one Latin word the user asked to open, without "后台", "官网", "website"; or null. */
export function openedWord(words) {
  let s = OPEN.exec(String(words ?? "").trim())?.[1]?.trim() ?? "";
  for (let t; (t = s.replace(TAIL, "").trim()) !== s;) s = t;
  return /^[a-z][a-z0-9-]+$/i.test(s) ? s : null;
}

/** Why open_app must not run yet: the judge's word is not the site the brain is about to open. Else null. */
export function unclearName(words, name, args) {
  if (name !== "open_app" || !(args?.url || args?.search)) return null;
  const word = openedWord(words), t = word && webTarget(args.app, args);
  if (!t || t.error || isSiteName(word)) return null;
  const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (plain(t.query ?? t.url).includes(plain(word)) || siteOf(word, t.host)) return null;
  return `the name was not heard clearly: a second hearing of the same words has "${word}", which is not ${t.query ? `"${t.query}"` : t.host}. ` +
    "Open nothing and search nothing now. Ask the user one short question, in the language they spoke: which app or site they mean, naming the likeliest one or two. Then stop and wait for the answer.";
}
