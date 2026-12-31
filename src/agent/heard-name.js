// Full duplex hears every take three times: the brain, the judge (voice-duplex.js) and the live subtitle. When one of the
// others has a word that is not the site the brain is about to open, the name was not heard clearly: "打开 term 后台" was
// "Turn" in every subtitle, and "Turn", "Terran", "Chrome" or "Temu" to the judge, while the brain went to temu, shopee
// or a made-up address (test PC, 2027-01-01). Then nothing is opened and the brain asks. Telling the brain to notice by
// itself did not work: 0 of 10 takes. A word that sounds like the site ("Tim" for temu) is the same name, spelled badly.
// Only a single Latin word is compared. A Chinese name does not spell its address, and a known site may have others.
import { isSiteName, siteOf } from "../apps/known.js";
import { soundsLike } from "../apps/phonetic.js";
import { webTarget } from "./weblink.js";

const OPEN = /^(?:请|請|帮我|幫我|麻烦你?|麻煩你?|please\s+|can you\s+)*(?:在浏览器(?:里|中)?|在瀏覽器(?:裡|中)?)?(?:打开|打開|进入|進入|访问|訪問|open(?:\s+up)?\s|go\s+to\s|visit\s)\s*(?:the\s+)?([^，,。.!！?？]+)/i;
const TAIL = /\s*(?:的|商家|卖家|賣家|管理|后台|後台|官网|官網|网站|網站|网页|網頁|首页|首頁|主页|主頁|中心|登录页?|登錄頁?|in (?:the |my )?browser|website|site|page|home ?page|admin|dashboard|back ?end|backstage)\s*$/i;

/** The one Latin word the user asked to open, without "后台", "官网", "website"; or null. */
export function openedWord(words) {
  let s = OPEN.exec(String(words ?? "").trim())?.[1]?.trim() ?? "";
  for (let t; (t = s.replace(TAIL, "").trim()) !== s;) s = t;
  return /^[a-z][a-z0-9-]+$/i.test(s) ? s : null;
}

const SAME = 0.7; // soundsLike with "temu": Term 0.88, Tim 0.78, Turn 0.65, Terran 0.52
/** Why open_app must not run yet: a hearing (the judge's words, the subtitle) names another site than the one it would open. Else null. */
export const unclearName = (hearings, name, args) => [].concat(hearings).reduce((why, words) => why ?? differs(words, name, args), null);

function differs(words, name, args) {
  if (name !== "open_app" || !(args?.url || args?.search)) return null;
  const word = openedWord(words), t = word && webTarget(args.app, args);
  if (!t || t.error || isSiteName(word)) return null;
  const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (plain(t.query ?? t.url).includes(plain(word)) || siteOf(word, t.host)) return null;
  if ((t.query ? t.query.split(/\s+/) : t.host.split(".").slice(0, -1)).some((x) => /^[a-z]/i.test(x) && soundsLike(word, x) >= SAME)) return null;
  return `the name was not heard clearly: another hearing of the same words has "${word}", which is not ${t.query ? `"${t.query}"` : t.host}. ` +
    "Open nothing and search nothing now. Ask the user one short question, in the language they spoke: which app or site they mean, naming the likeliest one or two. Then stop and wait for the answer.";
}
