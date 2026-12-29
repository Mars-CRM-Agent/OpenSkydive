// Which requests are about writing on the user's screen (docs/screen-board.md). wantsBoard: a page to solve,
// a question to explain, or writing on the screen itself ("做这张试卷", "讲一下第12题", "在旁边写出过程",
// "solve this page"): the planner gets mark_screen with a look of the screen up front and the board note.
// Ordinary requests never match ("打开计算器", "回答这个问题" in a chat, "写一封邮件"), so they stay as fast as
// before. isClear: the whole utterance asks to wipe the drawings ("擦掉", "清除标注", "clear"), handled with no
// model turn (board-clear.js).
import { APP, screenDrawWords } from "./screen-draw.js";

const PAPER = "(?:试卷|卷子|考卷|习题|练习题?|作业题?|测验|题目|这道题|那道题|这题|那题|此题|大题|小题|填空题?|选择题|应用题|几何题|函数题|题)";
const ZH = new RegExp([
  `(?:做|解|批改|批阅|讲|讲解|讲讲|讲一讲|分析|答)(?:一下|下|完)?(?:(?:屏幕|页面)上的?)?(?:这|那|整)?(?:一)?(?:张|份|道|个|页|些)?小?${PAPER}`,
  "第\\s*[0-9一二三四五六七八九十]+\\s*(?:题|小题|问)",
  "(?:这|那|此|本)道?题[^，。,.]{0,6}(?:图|画|写|讲|解|答案|过程|怎么做)",
  "(?:在|往)(?:屏幕|页面|题目?|试卷|卷子|空白处?|旁边|右边|左边|边上|页边)[^，。,.]{0,8}(?:写|画|标|圈)",
  "(?:写|标|画)(?:出|上|在)?[^，。,.]{0,4}(?:答案|解题过程|过程|步骤|解法)",
  "(?:答案|过程|步骤|解法)[^，。,.]{0,4}写(?:在|到|上)[^，。,.]{0,6}(?:横线|空白|题目?旁|试卷|卷子)",
  "(?:批注|标注一下这页|圈出[^，。,.]{0,6}(?:选项|答案|关键词|重点))",
].join("|"));
const EN = /\b(?:solve|answer|explain|work out|grade|mark|do)\b[^.?!]{0,30}\b(?:page|paper|worksheet|question|problem|exercise|quiz|test|exam|homework|equation)s?\b|\b(?:write|draw|annotate|sketch)\b[^.?!]{0,30}\bon (?:the |my |this )?(?:screen|page)\b|\bfill in the blanks?\b|\bannotate (?:this|the) (?:page|text|article|paragraph)\b/i;

// Maths drawn or written with no page to solve and no app named ("在屏幕上画个公式", "画一个函数给我", "在屏幕上画 y 等于 x
// 平方的图像", "draw the graph of y = x^2"): a formula is a text item and a function axes, curve and label, on the
// screen. 0.1.56 drew the first as freehand letters (screen drawing) and opened Notes for the second (founder, 2026-12-25).
// Code and spreadsheets keep their own words ("写一个 Python 函数", "在表格里写求和公式").
const MATH = /公式|方程|函数|函數|抛物线|拋物線|坐标系|座標系|[a-z]\s*(?:\(x\)\s*)?(?:=|＝|等于|等於)|\b(?:formula|equation|function|parabola|graph of)s?\b/i;
const DRAW_VERB = /[画畫绘繪](?!面|质|質|中画|中畫)|\b(?:draw|plot|graph|sketch)\b/i;
const WRITE_FORMULA = /[写寫][^，。,.!?！？]{0,12}?(?:公式|方程)|\bwrite\b[^.?!]{0,30}\b(?:formula|equation)s?\b/i;
const NOT_MATH = /代码|代碼|程序|程式|脚本|腳本|编程|編程|表格|单元格|單元格|\b(?:code|python|javascript|js|java|swift|rust|sql|cell|spreadsheet|sheet|numbers|vs ?code|xcode|terminal)\b/i;
export const mathWords = (text) => typeof text === "string" && MATH.test(text) && (DRAW_VERB.test(text) || WRITE_FORMULA.test(text)) && !APP.test(text) && !NOT_MATH.test(text);

const said = (messages) => messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => m.content);
// A picture asked for on the screen itself with no question, page or working in it ("在屏幕上画一个鹈鹕", "draw a cat
// on my screen") is a free drawing centred on the display (screen-draw.js), not the board.
const ABOUT_PAPER = /题|试卷|卷子|作业|练习|过程|答案|步骤|解法|批注|\b(?:page|paper|worksheet|question|problem|exercise|homework|equation|answer)s?\b/i;
export const boardWords = (text) => mathWords(text) || ((ZH.test(text) || EN.test(text)) && !(screenDrawWords(text) && !ABOUT_PAPER.test(text)));
export const wantsBoard = (messages) => said(messages).some(boardWords);

const CLEAR_ZH = /^(?:请|帮我|麻烦)?(?:把|将)?(?:屏幕上的?|刚才的?)?(?:板书|书写|字|标注|笔迹|画的|写的|标记|这些|它们|全部|所有)?(?:都)?(?:擦掉|擦除|擦了|擦干净|清除|清掉|清空|去掉|删掉)(?:屏幕上的?)?(?:板书|标注|笔迹|画的|写的|标记|这些|它们|全部|所有|内容)?(?:吧|一下|了|啊)?$/;
const CLEAR_EN = /^(?:please )?(?:clear|erase|wipe|remove)(?: (?:it|them|all|the|this|that|everything|drawings?|marks?|board|screen|annotations?|writing|off|up))*(?: please)?$/i;
/** The whole utterance asks to wipe the screen board. */
export function isClear(text) {
  const t = String(text ?? "").trim().replace(/[\s。.!！,，]+$/g, "").replace(/^[\s,，]+/, "");
  return t.length > 0 && t.length <= 24 && (CLEAR_ZH.test(t.replace(/\s+/g, "")) || CLEAR_EN.test(t));
}
