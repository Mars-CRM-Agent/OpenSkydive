// The words a request names are where they are printed (src/point/quoted.js). The pages are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePng } from "../src/executor/native/png.js";
import { markScreen } from "../src/point/mark.js";
import { arrowTo } from "../src/point/arrow-tail.js";
import { readLook } from "../src/point/look.js";
import { givenWords, quotedItems, quotedWords } from "../src/point/quoted.js";

// Token by token, as Windows reads CJK; one token a line, as macOS does.
const spread = (text, x, y, w = 16) => ({ text, tokens: [...text].map((c, i) => [c, x + i * w, y, w, 18]) });
const CHAT = [["周六早上八点在南门集合", 280, 100], ["记得带水壶，中午不下山", 280, 160], ["每个人带两份午饭就够了", 280, 220]];
const lines = CHAT.map(([t, x, y]) => spread(t, x, y)), whole = CHAT.map(([t, x, y]) => ({ text: t, tokens: [[t, x, y, t.length * 16, 18]] }));

test("the printed words are found from what was said, a number in either spelling", () => {
  for (const l of [lines, whole]) {
    assert.equal(quotedWords("在屏幕上把写着周六早上8点在南门的那条消息框出来", l), "周六早上八点在南门集合");
    assert.equal(quotedWords("在屏幕上给记得带水壶下面画一条线", l), "记得带水壶");
    for (const t of ["把周六早上八点下面那条消息框出来", "把周六早上八点的下一条消息框出来", "把第二条消息框出来", "打开计算器", "把这个圈出来"]) assert.equal(quotedWords(t, l), null, t);
  }
  assert.equal(quotedWords("在屏幕上把第三段框出来", [spread("在屏幕上把第三段框出来", 0, 0)]), null, "how to mark is not what to mark");
  const para = [{ text: "", tokens: "Bring your own water bottle. Lunch is at noon.".split(" ").map((t, i) => [t, 100 + i * 60, 50, 55, 18]) }];
  assert.equal(quotedWords("underline bring your own water on the page", para), "Bring your own water");
  assert.equal(quotedWords("underline the sentence bring your own water", para), "Bring your own water bottle.");
});

test("the one mark takes the words named, all of a message when the message is meant; other drawings are left alone", () => {
  const said = "在屏幕上把写着记得带水壶的那条消息框出来", rect = { type: "rect", x: 280, y: 215, w: 180, h: 28 };
  const on = (items, s = said) => quotedItems(items, { said: s, lines });
  assert.deepEqual(on([rect]), [{ ...rect, text: "记得带水壶，中午不下山" }]);
  assert.equal(on([{ ...rect, text: "记得带水壶" }])[0].text, "记得带水壶，中午不下山", "half of that message (Windows, 2026-12-26)");
  assert.equal(on([{ ...rect, text: "记得带水壶" }], "在屏幕上把记得带水壶框出来")[0].text, "记得带水壶", "no more than the words asked for");
  assert.equal(on([{ ...rect, text: "每个人带两份午饭" }])[0].text, "每个人带两份午饭", "its own printed words stand");
  assert.equal(on([rect, { type: "text", text: "记得带水壶，中午不下山", beside: 0 }]).length, 1, "a label that repeats the marked words is not written");
  assert.equal(on([rect, { type: "text", text: "要自己带水", beside: 0 }]).length, 2);
  const arrow = { type: "arrow", from: [600, 400], to: [470, 232] }, point = "在屏幕上画个箭头指向写着记得带水壶的那条消息";
  assert.equal(on([{ ...arrow, label: "记得带水壶" }], point)[0].label, undefined);
  assert.deepEqual(on([{ ...arrow, label: "看这里" }], point).map((it) => it.label ?? it.text), ["记得带水壶，中午不下山", "看这里"]);
  assert.equal(on([arrow, { type: "text", text: "写着记得带水壶的那条消息", beside: 0 }], point).length, 1, "a note that only says which message it is");
  assert.deepEqual(on([rect, rect]), [rect, rect]);
  assert.deepEqual(on([rect], "把第二条消息框出来"), [rect]);
  assert.deepEqual(on([rect], null), [rect]);
  const note = on([{ x: 700, y: 400, text: "这里要注意" }], "在屏幕上给写着记得带水壶的那条消息旁边标注几个字，这里要注意")[0];
  assert.deepEqual([note.x, note.y, note.free, note.note], [280 + 11 * 16, 160, true, true]);
  assert.equal(on([{ x: 700, y: 400, text: "42" }], "在屏幕上标注第三题的答案")[0].note, undefined, "an answer may still take its blank");
});

test("the sentence named, sent as words of its own, is the mark; a box drawn as one stroke is that box", () => {
  const said = "在屏幕上给写着记得带水壶的旁边标注几个字，这里要注意", on = (items) => quotedItems(items, { said, lines });
  const twice = on([{ type: "check", text: "记得带水壶，中午不下山", x: 250, y: 260 }, { type: "text", text: "这里要注意", x: 350, y: 260 }]);
  assert.deepEqual(twice.map((it) => [it.type, it.text]), [["underline", "记得带水壶，中午不下山"], ["text", "这里要注意"]]);
  assert.deepEqual(twice[0].from, [280, 178]);
  // Words that hold the named ones and are printed nowhere are a note.
  assert.equal(on([{ type: "text", text: "记得带水壶，山上没有水", x: 600, y: 160 }, { type: "text", text: "这里要注意", x: 350, y: 260 }])[0].type, "text");
  const note = { type: "text", text: "这里要注意", x: 385, y: 284 }, round = [[330, 284], [380, 284], [380, 300], [330, 300], [330, 284]];
  assert.deepEqual(on([{ type: "polyline", points: round }, note]).map((it) => [it.type, it.text]), [["rect", "记得带水壶"], ["text", "这里要注意"]]);
  assert.equal(on([{ type: "polyline", points: round.slice(0, 4), closed: true }, note])[0].type, "rect");
  assert.equal(on([{ type: "polyline", points: [[330, 284], [380, 300], [330, 300], [360, 270], [330, 284]] }, note])[0].type, "polyline");
});

// 1280x720: chat rows, and on the left a filled square whose lower edge reads like a blank.
const png = (rows = CHAT, dots = []) => {
  const width = 1280, height = 720, data = Buffer.alloc(width * height * 4, 245), set = (x, y, c) => { const i = (y * width + x) * 4; [data[i], data[i + 1], data[i + 2]] = c; };
  for (let y = 250; y < 288; y++) for (let x = 20; x < 58; x++) set(x, y, [100, 100, 205]);
  for (const [t, x0, y0] of rows) for (let y = y0; y < y0 + 18; y++) for (let x = x0; x < x0 + t.length * 16; x++) if ((x * 3 + y) % 7 < 3) set(x, y, [20, 20, 20]);
  for (const [x0, y0] of dots) for (let y = y0; y < y0 + 5; y++) for (let x = x0; x < x0 + 5; x++) set(x, y, [20, 20, 20]);
  return encodePng({ width, height, data });
};
const taken = (rows, dots) => async () => ({ display: { x: 0, y: 0, width: 1280, height: 720 }, dpi: 1, window: { id: 5, pid: 9, owner: "Chat", title: "", x: 0, y: 0, width: 1280, height: 700 }, png: png(rows, dots) });
const draw = async (items, said, rows = CHAT, dots) => {
  const take = taken(rows, dots), { look } = await readLook({ take, ocr: async () => rows.map(([t, x, y]) => spread(t, x, y)) }), events = [];
  look.words();
  await markScreen({ args: { items }, emit: (e) => events.push(e), take, picture: { kind: "look", look }, state: { refused: 0, fixes: 0, said } });
  return events[0]?.board;
};

test("a note stands beside the words named, at its size, and never in a coloured square", async () => {
  for (const at of [{ x: 40, y: 262 }, { x: 400, y: 272 }, { x: 900, y: 500 }]) {
    const t = (await draw([{ ...at, text: "这里要注意", color: "blue" }], "在屏幕上给写着记得带水壶的那条消息旁边标注几个字，这里要注意")).texts[0];
    assert.ok(t.size >= 14, `size ${t.size}`);
    assert.ok(t.x > 280 + 11 * 16 && t.x < 280 + 11 * 16 + 80 && Math.abs(t.y - 160) < 40, `at ${t.x},${t.y}`);
  }
});

test("a line, a box and an arrow drawn one message off land on the words named", async () => {
  const y = (b) => b.paths.flatMap((p) => p.pts.map((q) => q[1]));
  const line = y(await draw([{ type: "underline", from: [280, 245], to: [450, 245] }], "在屏幕上给写着记得带水壶的那条消息下面画一条线"));
  assert.ok(Math.min(...line) >= 176 && Math.max(...line) <= 192, String(line));
  const box = y(await draw([{ type: "rect", x: 276, y: 214, w: 190, h: 30 }], "在屏幕上把写着记得带水壶的那条消息框出来"));
  assert.ok(Math.min(...box) < 160 && Math.max(...box) > 178 && Math.max(...box) < 200, String(box));
  const tip = y(await draw([{ type: "arrow", from: [600, 400], to: [470, 232] }], "在屏幕上画个箭头，指向写着记得带水壶的那条消息"));
  assert.ok(Math.min(...tip) >= 155 && Math.min(...tip) <= 185, String(Math.min(...tip)));
});

test("a call that leaves out what the user said is completed: the kind of mark, the words to write", () => {
  const on = (items, said) => quotedItems(items, { said, lines }), rect = { type: "rect", x: 280, y: 215, w: 180, h: 28 };
  const line = on([rect], "在屏幕上给写着记得带水壶的那条消息下面画一条线")[0];
  assert.deepEqual([line.type, line.text, line.from], ["underline", "记得带水壶，中午不下山", [280, 178]]);
  assert.equal(on([{ type: "underline", from: [1, 1], to: [9, 1] }], "在屏幕上把写着记得带水壶的那条消息框出来")[0].type, "rect");
  const LINE = "在屏幕上给写着记得带水壶的那条消息下面画一条线", arrow = { type: "arrow", from: [300, 190], to: [460, 190], color: "red" };
  assert.deepEqual([on([arrow], LINE)[0].type, on([arrow], LINE)[0].color], ["underline", "red"], "an arrow where a line was asked for");
  assert.equal(on([rect], "在屏幕上画个箭头指向写着记得带水壶的那条消息")[0].type, "arrow");
  assert.equal(on([arrow], "在屏幕上画一条线指向写着记得带水壶的那条消息")[0].type, "arrow");
  const NOTE = "在屏幕上给写着记得带水壶的那条消息旁边标注几个字，这里要注意。";
  assert.equal(givenWords(NOTE), "这里要注意");
  assert.equal(givenWords("旁边写上：“别忘了”"), "别忘了");
  for (const s of ["旁边标注几个字，说明为什么", "把分析写在旁边", "把第三段框出来"]) assert.equal(givenWords(s), null, s);
  assert.equal(on([{ type: "text", text: "“记得带水壶” 这条消息旁边标注 “这里要注意”", x: 500, y: 165 }], NOTE).find((it) => it.type === "text").text, "这里要注意", "not the request round the words");
  assert.equal(givenWords(NOTE.replace("几个字，", "几个字。")), "这里要注意", "a pause heard as a full stop");
  const only = on([{ type: "underline", from: [280, 178], to: [460, 178] }], NOTE);
  assert.deepEqual([only.length, only[1].text, only[1].beside], [2, "这里要注意", 0]);
  const both = on([{ type: "text", text: "记得带水壶" }, { type: "text", text: "这里要注意", x: 500, y: 165 }], NOTE);
  assert.deepEqual(both.map((it) => [it.type, it.text]), [["underline", "记得带水壶，中午不下山"], ["text", "这里要注意"]], "the marked words written out are the mark");
});

test("a short note is not left half over a printed line", async () => {
  const b = await draw([{ type: "underline", text: "记得带水壶" }, { type: "text", text: "这里要注意", x: 300, y: 212 }], "在屏幕上给写着记得带水壶的那条消息旁边标注几个字，这里要注意。");
  const t = b.texts[0], over = CHAT.filter(([w, x, y]) => t.x < x + w.length * 16 && t.x + 5 * t.size > x && t.y + 3 < y + 18 && t.y + t.size * 1.2 > y + 3);
  assert.deepEqual(over, [], JSON.stringify([t.x, t.y, t.size]));
});

test("that sentence is one sentence, also when the call's text runs on into the next", () => {
  const page = [spread("旧胶水要先刮干净，不然粘不牢。刮的时候慢一点。", 40, 100), spread("旧胶水要先刮干净，不然粘不牢。刮的时候慢一点。", 40, 300)];
  const on = (said) => quotedItems([{ type: "underline", text: "旧胶水要先刮干净，不然粘不牢。刮的时候慢一点。" }], { said, lines: page })[0].text;
  assert.equal(on("在屏幕上给旧胶水要先刮干净那句话下面画一条线"), "旧胶水要先刮干净，不然粘不牢。");
  assert.equal(on("在屏幕上给写着旧胶水要先刮干净的那条消息下面画一条线"), "旧胶水要先刮干净，不然粘不牢。刮的时候慢一点。", "a message is all of it");
});

test("a ring nobody asked for round half a sentence is a line under all of it", () => {
  const ring = { type: "circle", x: 300, y: 168, r: 18, color: "red" }, on = (said) => quotedItems([ring], { said, lines })[0];
  const line = on("在屏幕上标注写着记得带水壶的那条消息");
  assert.deepEqual([line.type, line.text, line.color], ["underline", "记得带水壶，中午不下山", "red"]);
  assert.equal(on("在屏幕上把写着记得带水壶的那条消息圈出来").type, "circle", "a ring was asked for");
});

test("an arrow with a rough spot points at the words the mark beside it names", async () => {
  const arrow = { type: "arrow", from: [420, 110], to: [420, 160] }, line = { type: "underline", text: "记得带水壶" }, said = "在屏幕上画个箭头，指向写着记得带水壶的那条消息";
  assert.deepEqual(quotedItems([arrow, line], { said, lines }).map((it) => it.text), ["记得带水壶", "记得带水壶"]);
  const b = await draw([arrow, line], said), [tail, tip] = b.paths[0].pts;
  assert.ok(tip[1] > 160 && tip[1] < 178 && tail[0] < 280 && Math.abs(tip[0] - 280) < 10, `from the free side: ${JSON.stringify([tail, tip])}`);
  // Another request's arrow, one with words of its own, and one beside a box without words stand.
  assert.equal(quotedItems([arrow, line], { said: "在屏幕上给写着记得带水壶的那条消息下面画一条线", lines })[0].text, undefined);
  assert.equal(quotedItems([{ ...arrow, text: "每个人带两份午饭" }, line], { said, lines })[0].text, "每个人带两份午饭");
  assert.equal(quotedItems([arrow, { type: "rect", x: 270, y: 150, w: 90, h: 40 }], { said, lines })[0].text, undefined);
});

test("a note stands by the marked line, not at the end of another one", async () => {
  // A title and three lines as on the page where it went wrong: the nearest free place was right of the title.
  const page = [["怎样修一把旧木椅", 280, 60], ["先把椅子倒过来放在毯子上用手检查每一处接口", 280, 100], ["旧胶水要先刮干净不然新胶水粘不牢", 280, 130], ["涂胶以后用夹子固定一夜第二天再坐上去试一试", 280, 160]];
  const said = "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。";
  const b = await draw([{ type: "text", text: "这里要注意", x: 420, y: 112 }, { type: "underline", text: "旧胶水要先刮干净不然新胶水粘不牢" }], said, page), t = b.texts[0];
  assert.ok(t.y + t.size > 130 && t.y < 156, `beside its line: ${JSON.stringify([t.x, t.y, t.size])}`);
  assert.ok(t.x + 5 * t.size < 280 || t.x > 280 + 16 * 16, "and off its words");
  // Given a spot on the print past a half-marked sentence, it is not left at the end of the title either.
  const half = await draw([{ type: "underline", text: "旧胶水要先刮干净" }, { type: "text", text: "这里要注意", x: 415, y: 132 }], said, page), n = half.texts[0];
  assert.ok(n.y + n.size > 130 && n.y < 156, `beside its line: ${JSON.stringify([n.x, n.y, n.size])}`);
});

test("a note written far past the end of the marked line comes back to it; one by the line's end stays", async () => {
  const page = [["怎样修一把旧木椅", 280, 60], ["先把椅子倒过来放在毯子上", 280, 100], ["旧胶水要先刮干净", 280, 130], ["涂胶以后用夹子固定一夜", 280, 160]];
  const said = "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。", at = async (x) => (await draw([{ type: "underline", text: "旧胶水要先刮干净" }, { type: "text", text: "这里要注意", x, y: 132 }], said, page)).texts[0];
  const far = await at(640), near = await at(450);
  assert.ok(far.x < 280 + 8 * 16 + 120 && far.y + far.size > 130 && far.y < 156, JSON.stringify([far.x, far.y]));
  assert.ok(near.x > 440, "a place of the planner's own by the line is kept");
  // Two lines down, at the end of another sentence, it read as a word on that one (Windows, 2026-12-26).
  const low = (await draw([{ type: "underline", text: "旧胶水要先刮干净" }, { type: "text", text: "这里要注意", x: 480, y: 160 }], said, page)).texts[0];
  assert.ok(low.y + low.size > 130 && low.y < 156, JSON.stringify([low.x, low.y]));
  // No room by the line itself: an analysis is not moved beside other lines, where it would read as about those.
  const long = "旧胶水要先刮干净不然新胶水粘不牢刮的时候顺着木纹走动作轻一点别伤到榫头涂胶以后夹一夜", text = "这一句说明旧胶水不清掉，新胶水就粘不牢";
  const short = [180, 210, 240, 270, 300, 330, 360].map((y) => ["下一步", 20, y]);
  const kept = (await draw([{ type: "underline", text: long }, { type: "text", text, x: 300, y: 330, size: 16 }], "在屏幕上标注旧胶水要先刮干净那句话并分析", [[long, 20, 130], ["另一栏里的字也占着这一行", 740, 130], ...short])).texts[0];
  assert.ok(kept.y > 290, JSON.stringify([kept.x, kept.y]));
});

test("a note beside an arrow stands by the line the arrow points at, not level with the next one", async () => {
  const rest = "刮的时候顺着木纹走动作轻一点", page = [["先把椅子倒过来放在毯子上", 200, 100], ["旧胶水要先刮干净" + rest, 200, 130], ["涂胶以后用夹子固定一夜", 200, 160], ["先把椅子倒过来放在毯子上用手检查每一处接口松动的地方贴上胶带", 200, 200]];
  const { texts, paths } = await draw([{ type: "arrow", text: "旧胶水要先刮干净", from: [100, 140], to: [190, 140] }, { type: "text", text: "这里要注意", x: 330, y: 132 }], "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。", page);
  const n = texts[0], mid = n.y + n.size * 0.65;
  assert.equal(paths.length, 2);
  assert.ok(mid > 128 && mid < 150 && (n.x >= 200 + 22 * 16 || n.x + 5 * n.size < 200), JSON.stringify([n.x, n.y]));
});

test("the label of the only mark is a note, off the print like one", () => {
  const said = "在屏幕上画个箭头，指向写着记得带水壶的那条消息", arrow = { type: "arrow", text: "记得带水壶", from: [420, 110], to: [420, 160], color: "red", label: "这里要注意" };
  const items = quotedItems([arrow], { said, lines });
  assert.deepEqual([items[0].label, items[1]], [undefined, { type: "text", text: "这里要注意", free: true, beside: 0, note: true, color: "red" }]);
  assert.equal(quotedItems([arrow, { ...arrow, text: "每个人带两份午饭" }], { said, lines }).length, 2, "two marks keep their own labels");
});

test("the printed words sent back alone are marked the way the request says", () => {
  const on = (said, items = [{ text: "记得带水壶" }]) => quotedItems(items, { said, lines })[0], line = "在屏幕上给记得带水壶这句话下面画一条线";
  assert.deepEqual([on(line).type, on(line).text], ["underline", "记得带水壶，中午不下山"]);
  assert.equal(on("在屏幕上把记得带水壶框出来").type, "rect");
  assert.equal(on("在屏幕上把记得带水壶标出来").type, "rect", "no way named");
  // Words to write as well: the note is the planner's to give.
  assert.notEqual(on("在屏幕上给记得带水壶画一条线，并写上几个字").type, "underline");
});

test("a note that touches its line's full stop moves off it; a colour hard to see on the page stays by its mark", async () => {
  const page = [["先把椅子倒过来放在毯子上", 280, 100], ["旧胶水要先刮干净", 280, 130], ["涂胶以后用夹子固定一夜", 280, 160]], said = "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。", end = 280 + 8 * 16;
  const at = async (text, rest = {}) => (await draw([{ type: "underline", text: "旧胶水要先刮干净" }, { type: "text", text, ...rest }], said, page, [[end + 4, 142]])).texts[0];
  const touching = await at("这里要注意", { x: end + 5, y: 131 }), close = await at("这里要注意", { x: end + 12, y: 131 }), clear = await at("这里要注意", { x: end + 24, y: 131 });
  assert.ok(touching.x >= end + 9 && touching.x < end + 32 && touching.y === 131, JSON.stringify([touching.x, touching.y]));
  assert.ok(close.x > end + 12 && close.x < end + 32, `all but touching: ${close.x}`);
  assert.equal(clear.x, end + 24, "one that touches nothing stands");
  const between = await at("这里要注意", { x: end + 24, y: 142 });
  assert.ok(between.x > end && between.x <= end + 24 && Math.abs(between.y - 129) < 3, `half a line down: ${[between.x - end, between.y]}`);
  const orange = await at("这里要注意", { color: "orange" });
  assert.ok(orange.x < end + 100 && Math.abs(orange.y - 130) < 12, JSON.stringify([orange.x, orange.y]));
});

test("of several copies of a sentence, one that stands on one line is marked, and an arrow to it stays short", async () => {
  const full = "先把椅子倒过来放在毯子上用手检查每一处接口松动的地方贴上胶带然后再看", left = 20;
  const page = [["旧胶水要先刮干净", left, 100], [`${full.slice(0, 30)}旧胶水要`, left, 130], [`先刮干净${full}`, left, 160], [full, left, 190], [full, left, 220], [full, left, 250]];
  const box = (await draw([{ type: "rect", x: 300, y: 140, w: 120, h: 24 }], "在屏幕上把旧胶水要先刮干净这几个字框出来", page)).paths[0].pts, ys = box.map((p) => p[1]);
  assert.ok(Math.max(...ys) < 130 && Math.min(...ys) > 80, `round the unbroken copy: ${JSON.stringify(box)}`);
  // The planner's tail is far off and every way there crosses print.
  const near = arrowTo({ x: 20, y: 100, w: 128, h: 18 }, { tail: [560, 240], print: Array.from({ length: 12 }, (_, i) => ({ x: 0, y: i * 24 + 4, w: 700, h: 20 })) });
  assert.ok(Math.hypot(near.tail[0] - near.tip[0], near.tail[1] - near.tip[1]) < 120, JSON.stringify(near));
  const free = arrowTo({ x: 20, y: 100, w: 128, h: 18 }, { tail: [560, 240], print: [] });
  assert.deepEqual(free.tail, [560, 240], "on free paper the planner's own tail stands");
});

test("an arrow that comes from its note stops at the edge of the words", async () => {
  const page = [["先把椅子倒过来放在毯子上", 64, 100], ["旧胶水要先刮干净", 64, 133], ["涂胶以后用夹子固定一夜", 64, 166]];
  const b = await draw([{ type: "text", text: "这里要注意", x: 300, y: 131, size: 15 }, { type: "arrow", text: "旧胶水要先刮干净", from: [330, 142], to: [196, 142] }], "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。", page);
  const shaft = b.paths.find((p) => p.pts.length === 2), t = b.texts[0], right = Math.max(...shaft.pts.map((p) => p[0]));
  assert.ok(right < t.x && right > t.x - 20 && Math.min(...shaft.pts.map((p) => p[0])) < 210, JSON.stringify([shaft.pts, t.x]));
});

test("that sentence is all of it when the page spells it another way than it was heard (macOS, 2026-12-26)", () => {
  const page = [spread("舊膠水要先刮乾淨，不然新膠水黏不牢。", 60, 300), spread("刮的時候順著木紋走，動作輕一點。", 60, 340)];
  const on = (said, text, l = page) => quotedItems([{ type: "underline", from: [61, 318], to: [242, 318], text }], { said, lines: l })[0].text;
  const said = "在荧幕上给旧胶水药先刮干净那句话，下面画一条线，并在右侧空白处用繁体中文写一句简短说明。";
  assert.equal(on(said, "舊膠水要先刮乾淨"), "舊膠水要先刮乾淨，不然新膠水黏不牢。");
  assert.equal(on("在荧幕上给旧胶水药先刮干净下面画一条线", "舊膠水要先刮乾淨"), "舊膠水要先刮乾淨", "the words alone were asked for");
  assert.equal(on("在荧幕上给旧胶水药先刮干净的下一句画一条线", "刮的時候順著木紋走"), "刮的時候順著木紋走");
  assert.equal(on("在荧幕上给那句话画一条线", "膠水"), "膠水", "too short to tell which sentence");
  // The planner gave a place only, one line too low, or a sentence that is not there: the words heard lead to the right one.
  for (const heard of ["在屏幕上给旧胶水要先刮干净，那句话，下面画一条线。", said]) for (const text of [undefined, "這句不在頁面上面"]) assert.equal(quotedItems([{ type: "line", from: [62, 358], to: [326, 358], ...(text && { text }) }], { said: heard, lines: page })[0].text, "舊膠水要先刮乾淨，不然新膠水黏不牢。");
  assert.equal(quotedItems([{ type: "line", from: [62, 358], to: [326, 358] }], { said: "在屏幕上给涂胶以后用夹子那句话画一条线", lines: page })[0].text, undefined, "not on the page");
});

test("a note too tall for the rows is set at a sentence's size at the end of its line, not far off", async () => {
  const wide = "先把椅子倒过来放在毯子上用手检查每一处接口再看榫头有没有松动最后擦干净", page = [36, 68, 100, 162, 194, 226].map((y) => [wide, 64, y]).concat([["旧胶水要先刮干净", 64, 133]]);
  const b = await draw([{ type: "underline", text: "旧胶水要先刮干净" }, { type: "text", text: "这里要注意", x: 700, y: 400, size: 33 }], "在屏幕上给旧胶水要先刮干净那句话旁边标注几个字，这里要注意。", page), t = b.texts[0];
  assert.ok(t.size >= 14 && t.size <= 16, `size ${t.size}`);
  assert.ok(t.y + t.size > 133 && t.y < 156 && t.x < 64 + 8 * 16 + 40, JSON.stringify([t.x, t.y]));
});
