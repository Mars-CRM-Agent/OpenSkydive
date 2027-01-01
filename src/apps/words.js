// What a sentence asks of an app, read from its words alone: {verb, name, only, correction}.
//   verb "open" (打开, 启动, launch) or "show" (切到, 调出, 切到前台, switch to, bring ... to the front)
//   name the words that name the app, as the user said them; resolve.js finds the app
//   only the sentence asks for nothing else, so the program can do it without a planner
//   correction the user says the last target was wrong ("不是，我说的是欧卡")
// Nothing here knows an app's name: whether `name` is an app at all is the inventory's answer.
const LEAD = /^(?:(?:请|麻烦|帮我|帮忙|给我|替我|劳驾|现在|马上|立刻|赶紧|快|先|再|重新|又|那就?|就|然后|接着|好的?|行|嗯+|呃+|额|哦|喂|嘿|你|我想|我要|我想要|我需要|能不能|可不可以|可以|能|(?:please|can you|could you|would you|now|then|ok(?:ay)?|hey|and|just|again)(?![a-z]))[\s，,、。.!！]*)+/i;
const TAIL = /(?:[\s，,。.!！?？~、]|一下子?|下|吧|呀|啊|哦|呢|吗|嘛|了|谢谢|看看|看一看|看一下|看下|(?<![a-z])(?:please|for me|now|again|thanks?|thank you))+$/i;
const KIND = /(?:的)?(?:这个|那个)?(?:的)?\s*(?:全屏|应用程序|应用|软件|程序|窗口|界面|客户端|app|application|window)$/i;
const FRONT_ZH = "(?:最前面?|前台|前面|最上面?|上面|顶层|屏幕上|桌面上|我面前|眼前)";

const SHOW_ZH = "(?:切换?回?到?|切去|换到|换成|跳到|跳转到|回到|调出来?|叫出来?|显示出?来?|唤出|唤起|调回|激活|聚焦到?)";
const OPEN_ZH = "(?:打开|开启|启动|运行|点开|开一下|开)";
const TO_FRONT = `(?:切换?|放|调|拿|弄|带|移|提|挪|置|显示|摆)(?:回|到|在|于)*${FRONT_ZH}(?:来|去)?`;
const PATTERNS = [
  ["show", new RegExp(`^(?:把|将|让)\\s*(?<n>.+?)\\s*(?:${TO_FRONT}|切换?(?:过来|出来|回来)|调(?:过来|出来|回来)|叫出来|显示出来|弄出来)$`, "i")],
  ["open", /^(?:把|将)\s*(?<n>.+?)\s*(?:打开|开启|启动|运行起来|开起来)$/i],
  ["show", new RegExp(`^(?:切换?到|放到|调到|回到)${FRONT_ZH}[\\s，,:：]*(?<n>.+)$`, "i")],
  ["show", new RegExp(`^${SHOW_ZH}\\s*(?<n>.+?)\\s*(?:的)?(?:(?:到|在)?${FRONT_ZH}(?:来|去)?|那边|那里|上)?$`, "i")],
  ["open", new RegExp(`^${OPEN_ZH}\\s*(?<n>.+?)(?:\\s*(?:并|然后)?${TO_FRONT})?$`, "i")],
  ["show", new RegExp(`^(?<n>.+?)\\s*${TO_FRONT}$`, "i")],
  ["show", /^(?:bring|move|put)\s+(?:up\s+)?(?<n>.+?)(?:\s+(?:back\s+)?(?:up|to (?:the )?(?:front|top|foreground)|forward|in front))?$/i],
  ["show", /^(?:switch|go|change|jump|get|take me)\s+(?:back\s+)?(?:over\s+)?to\s+(?<n>.+)$/i],
  ["show", /^(?:show|activate|focus(?: on)?|foreground)\s+(?:me\s+)?(?<n>.+)$/i],
  ["open", /^(?:open(?: up)?|launch|start(?: up)?|run|fire up)\s+(?<n>.+)$/i],
];
// "不是，我说的是欧卡", "不对，是欧卡", "我要的是欧卡不是微信", "no, I meant Orca".
const WRONG = /^(?:不是|不对|错了|搞错了?|你?(?:又)?(?:搞|弄|认|听|打|开|切)错了?|no(?:pe)?\b|wrong\b|not that\b)/i;
const MEANT = /(?:我(?:说|要|指|讲|想|叫你)[^，,。]{0,6}?的?是|应该是|而是|是|i (?:said|meant|mean|want(?:ed)?)|it(?:'s| is))\s*(?<n>[^，,。.!！?？]+)/i;
const CLAUSE = /[，,。;；!！?？\n]|\.(?=\s|$)|然后|接着|并且|并(?=[\u3400-\u9fff])|之后|\band then\b|\bthen\b|\band\b/i;
const NOT_NAME = /^(?:它|他|她|这个?|那个?|这里|那里|刚才(?:的|那个)?|上一个|下一个|[去来]|回去|回来|前台|前面|最前面?|桌面|后台|全屏|声音|音量|灯|门|网页|链接|文件|it|this|that|them|there|back|full ?screen)$/i;
const MAX_HAN = 14, MAX_LATIN = 40;

const trim = (s) => s.replace(LEAD, "").replace(TAIL, "").trim();

/** The app name inside a phrase: quotes, "the", "这个" and "应用" taken off. Null when it cannot be a name. */
export function cleanName(phrase) {
  let n = trim(String(phrase ?? "")).replace(/^["'“”‘’「『《]+|["'“”‘’」』》]+$/g, "").replace(/^(?:the|my|一下|这个|那个|我的)\s*/i, "");
  n = n.replace(KIND, "").replace(TAIL, "").trim() || n;
  if (!n || NOT_NAME.test(n) || /[，,。;；!！?？\n]/.test(n)) return null;
  return n.length <= (/\p{Script=Han}/u.test(n) ? MAX_HAN : MAX_LATIN) ? n : null;
}

function match(clause) {
  const s = trim(clause);
  for (const [verb, re] of PATTERNS) {
    const n = cleanName(re.exec(s)?.groups?.n);
    if (n) return { verb, name: n };
  }
  return null;
}

/** What each "open X" or "switch to X" of a sentence names, as said: [{phrase, led}]. led false: a bare clause right after one
 *  ("open Notes, Terminal"). A clause that only mentions opening ("不要打开 X", "how to open X") gives none. */
export function openPhrases(text) {
  const out = [];
  let after = false;
  for (const part of String(text ?? "").split(CLAUSE)) {
    const s = trim(part ?? "");
    if (!s) continue;
    const n = PATTERNS.map(([, re]) => re.exec(s)?.groups?.n).find(Boolean);
    if (n || after) out.push({ phrase: n ?? s, led: !!n });
    after = !!n || (after && !!cleanName(s));
  }
  return out;
}
const ARTICLE = /^(?:(?:the|my|an?|new)\s+|一下|这个|那个|我的|一?个|新的?|电脑[上里]?的|系统自?带?的)\s*/i;
/** A phrase without the words around a name ("一个新的终端窗口": 终端), whatever its length. */
export function exactly(phrase) {
  let n = trim(String(phrase ?? "")), was;
  do { was = n; n = n.replace(ARTICLE, "").replace(KIND, "").replace(TAIL, "").trim() || was; } while (n !== was);
  return n;
}

/** The app request a sentence makes, or null. The last clause that names one wins: a person corrects forward. */
export function appRequest(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw.length > 400) return null;
  const more = MORE.test(raw); // asks for something besides opening it
  const parts = raw.split(CLAUSE).map((s) => s?.trim()).filter(Boolean);
  const correction = isCorrection(raw);
  if (correction) {
    const own = parts.map(match).filter(Boolean).at(-1);
    // "不是微信，是欧卡": the wrong one is named too, so the last "是 X" is what was meant.
    const said = parts.map((p) => cleanName(/^(?:不是|不要)/.test(p) ? "" : MEANT.exec(p)?.groups.n)).filter(Boolean).at(-1);
    const name = own?.name ?? said ?? null;
    return { verb: own?.verb ?? "show", name, only: !!name && !more && parts.length <= 3, correction: true };
  }
  const hits = parts.map((p) => ({ p, m: match(p) }));
  const named = hits.filter((h) => h.m);
  if (!named.length) return null;
  const only = !more && hits.every((h) => h.m || !trim(h.p) || FILLER.test(trim(h.p))) && new Set(named.map((h) => h.m.name)).size === 1;
  return { ...(only ? named.at(-1).m : named[0].m), only, correction: false };
}
/** "把佐卡全屏", "微信最大化", "make Orca full screen": the app whose window the words are about, or null. */
export function windowRequest(text) {
  for (const p of String(text ?? "").split(CLAUSE)) {
    const s = trim(p ?? "").replace(/^(?:(?:把|将|让|是|make|maximi[sz]e|put|打开|切换?到|open)\s*)+/i, "");
    if (LEAVE_FULL.test(s) || !BIGGER.test(s)) continue;
    const n = cleanName(s.replace(BIGGER, " ").replace(/\s+(?:的|成|到|to|into|in)?\s*$|的$/i, ""));
    if (n && !IN_APP.test(n)) return { verb: "window", name: n, only: false, correction: false };
  }
  return null;
}
/** "退出一下，全屏" is one phrase the recognizer cut in two. */
export const mend = (text) => String(text ?? "").replace(/((?:退出|取消)[^，,。]{0,3})[，,、]\s*(?=全屏)/g, "$1");
/** "把佐卡全屏", "不对，是浏览器全屏，你先退出一下全屏" and nothing else: the program can do it. Null for a longer request. */
export function fullRequest(text, os = process.platform) {
  const raw = mend(text).trim(), r = raw.length <= 60 ? windowRequest(raw) : null, FULL = os === "win32" ? /全屏|最大化|full ?screen|maximi[sz]e/i : /全屏|full ?screen/i;
  const small = (s) => !s || FILLER.test(s) || !s.replace(WRONG, "").trim() || !trim(s.replace(LEAVE_FULL, "")) || /^全屏$/.test(s);
  if (!r || !raw.split(CLAUSE).every((p) => { const s = trim(p ?? ""); return small(s) || (FULL.test(s) && windowRequest(s)?.name === r.name); })) return null;
  return { ...r, only: true, correction: isCorrection(raw) };
}
// "现在全屏", "整个都全屏": words about how, not a name.
const NO_NAME = /整个|全部|当前|现在|直接|自动|继续|保持|默认|进入|进去|切换|变成|一下|这个|那个|它|都|想|要|用|个|的|\b(?:it|this|that|go|in|to|into|the|please|now)\b|\s/gi;
/** fullRequest when its words do name something, so that a name no app has is asked about, not taken for the app in front. */
export function namedWindow(text, os = process.platform) {
  const r = fullRequest(text, os);
  return r && r.name.replace(NO_NAME, "").length >= 2 ? r : null;
}
/** The name without a first syllable that was 把, misheard: "巴朵卡全屏" was "把佐卡全屏" (Mars-Live, 2026-12-27). Null when it has none. */
export const withoutBa = (name) => /^[巴八吧爸拔罢霸](?=..)/.exec(String(name ?? "")) ? String(name).slice(1) : null;
/** "退下" and nothing else sends the command bar away; no app is meant. */
export const isDismissal = (text) => /^(?:退下?|下去|走开|go away|dismiss(?:ed)?)$/i.test(trim(String(text ?? "")));
// Things inside an app, or no app at all: "把视频全屏" names no app.
const IN_APP = /窗口|屏幕|画面|视频|影片|图|照片|字|页|内容|幻灯片|演示|文档|文件|表格|\b(?:window|screen|video|picture|image|page|text|font|slides?)\b/i;
const BIGGER = /(?:切换?|变|弄|调|改|放|设)?(?:成|到|为)?(?:全屏|最大化|放大)(?:显示|一点儿?|一些|点)?|\b(?:to |into )?full ?screen\b|\bmaximi[sz]e\b/i;
/** "退出全屏": out of full screen, not out of the app. */
export const LEAVE_FULL = /(?:退出|取消|关闭|关掉|离开|结束|不要)[^，,。.!！?？]{0,3}全屏|\b(?:exit|leave|quit|end|stop) full ?screen\b/i;
/** The user wants a window larger or full screen, not out of it. */
export const wantsBigger = (text) => { const s = String(text ?? "").replace(LEAVE_FULL, " "); return /全屏|最大化|放大|大一?[点些]|太小|\b(?:full ?screen|maximi[sz]e|bigger|larger|too small)\b/i.test(s); };
/** The user asks to end an app; "退出全屏" does not. */
export const asksQuit = (text) => /退出|关闭|关掉|关了|退掉|结束|杀掉|重启|\b(?:quit|close|exit|kill|end|restart)\b/i.test(String(text ?? "").replace(new RegExp(LEAVE_FULL.source, "gi"), " "));
/** The size is about what is inside the window: its text, its page, a picture, a zoom level. */
export const aboutPage = (text) => onlyText(text) || /网页|页面|内容|图片|照片|地图|图表|比例|缩放|\d+\s*%|百分之|\b(?:page|content|picture|image|map|zoom)\b/i.test(String(text ?? ""));
const MORE = /全屏|最大化|最小化|放大|缩小|隐藏|关闭|关掉|退出|\b(?:full ?screen|maximi[sz]e|minimi[sz]e|zoom|hide|close|quit)\b/i;
const FILLER = /^(?:好的?|行|谢谢|对|是的|听到了?吗|知道了?吗|可以吗|thanks?|thank you|ok(?:ay)?|yes|please)$/i;

/** The user says what was just done is wrong. */
export function isCorrection(text) {
  const s = String(text ?? "").replace(LEAD, "").trim();
  return WRONG.test(s) || /^是(?!的|啊|呀|吗|不是|否)[^，,。]{1,12}全屏/.test(s) || /(?:^|[，,。.!！\s])(?:不是|不对|搞错|弄错|认错|听错|错了)/.test(s) || /我(?:说|要|指)的是/.test(s) || /\bi (?:said|meant)\b/i.test(s);
}

/** A name that is only known as a website or web service from these words ("抖音官网", "temu 后台", "github.com"). */
export const saysWeb = (text) => /网站|网页|官网|后台|网址|链接|登录页|搜索|搜一?下|浏览器|瀏覽器|\b(?:website|web ?page|site|url|link|online|browser|search|google)\b|\b[\w-]+\.(?:com|cn|net|org|io|ai|co|dev|app|so|fun|tv|me)\b/i.test(String(text ?? ""));

// Words that name the command bar itself; without them "放大一点" means the app the user looks at.
export const namesBar = (text) => /命令栏|命令列|输入框|輸入框|输入栏|对话框|搜索框|你的(?:窗口|框|字|界面|回答)|你自己|这个框|回答的?字|答案的?字|悬浮|浮窗|open ?skydive|\b(?:command|input|your) (?:bar|box|window|text)\b/i.test(String(text ?? ""));
/** Only the letters are too small or large, nothing about a window ("字太小了"). */
export const onlyText = (text) => /字|文字|字体|字體|字号|\b(?:font|text)\b/i.test(String(text ?? "")) && !/窗口|屏|全屏|\b(?:window|screen)\b/i.test(String(text ?? ""));
/** The user asks to put an app out of sight; "退下" and "go away" are said to the command bar. */
export const asksAway = (text) => /隐藏|隱藏|最小化|收起|藏起来|回到桌面|显示桌面|\b(?:hide|minimi[sz]e|show (?:the )?desktop)\b/i.test(String(text ?? ""));

const GROW = /^(?:(?:把|将)?(?:它|这个窗口|整个窗口|窗口|这个)|再|make (?:it|this|the window)|put (?:it|this) (?:in|into))*\s*(?:切换?|变|弄|调|改|设)?(?:成|到|为)?(?:放大|全屏|最大化|full ?screen|maximi[sz]e(?: (?:it|this|the window))?|bigger|larger)(?:显示|一点儿?|一些|点)?$/i;
const SMALL = /^(?:这个|它|窗口|现在|还是|有点儿?|实在)*太?小$|^(?:it(?:'s| is) )?too small$/i;
/** "放大一点，现在太小了", "全屏" and nothing else, with no app, page or command bar named: {full} is true when full screen itself was asked. */
export function sizeRequest(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw.length > 40 || namesBar(raw) || aboutPage(raw) || isCorrection(raw) || LEAVE_FULL.test(raw)) return null;
  const parts = raw.split(CLAUSE).map((p) => trim(p ?? "")).filter((s) => s && !FILLER.test(s));
  return parts.some((s) => GROW.test(s)) && parts.every((s) => GROW.test(s) || SMALL.test(s)) ? { full: /全屏|最大化|full ?screen|maximi[sz]e/i.test(raw) } : null;
}
/** A question about what is on the screen: its answer is only true at that moment. */
export const asksScreen = (text) => /(?:屏幕|桌面|画面|前台|最前面?|窗口|页面|界面|网页)[^，,。]{0,10}(?:什么|啥|哪些|哪个|几个|写着|写了|显示|报错|内容|情况)|(?:看得?到|看得?见|看一?下|看看)[^，,。]{0,8}(?:屏幕|桌面|画面|窗口|页面|界面|什么|啥)|我(?:现在|正)?(?:在看|开着|打开的是)[^，,。]{0,4}(?:什么|啥|哪)|\b(?:what(?:'s| is| are| do you see| can you see| does)?|describe|read|tell me what)\b[^.?!]{0,36}\b(?:screen|desktop|window|page|in front|open|shown|displayed|say|says|showing)\b/i.test(String(text ?? ""));
const DOES = /打开|切[到换回]|点[击开一]|按|全屏|放大|缩小|最[大小]化|关[闭掉了上]|退出|隐藏|输入|写(?!着|的|了|什|啥)|填|发[送给到]|复制|粘贴|保存|删|移|拖|整理|翻译|搜|算|修改|改成|设置|新建|创建|重命名|帮我(?!看)|\b(?:click|press|type|write|send|copy|paste|save|delete|remove|move|drag|close|quit|hide|switch|calculate|compute|edit|change|rename|create|then|full ?screen|maximi[sz]e)\b|\bopen (?!on\b|in\b|now\b|right\b)\w/i;
/** Only such a question and nothing to do ("我现在屏幕上是什么"): it is answered by looking. */
export const onlyAsksScreen = (text) => asksScreen(text) && !DOES.test(String(text ?? ""));
/** The words are about how large something is. */
export const aboutSize = (text) => wantsBigger(text) || LEAVE_FULL.test(String(text ?? "")) || /太大|缩小|小一?[点些]|还原|\b(?:smaller|shrink|restore|too (?:big|large))\b/i.test(String(text ?? ""));
