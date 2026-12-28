// The "ten everyday Mac tasks" block of README.md, README.zh-CN.md and README.zh-TW.md, rendered from the
// published everyday benchmark (site/benchmarks/everyday.json) and the GIF manifest that bench/readme-gifs.js
// writes. Every number comes from those two files; nothing here states a result. Task titles and tool names are
// the site's own (bench/site-strings-everyday*.js), so the README and openskydive.bot say the same thing.
import { EVERYDAY } from "./site-strings-everyday.js";

export const START = "<!-- everyday:start (bench/readme-gifs.js; do not edit by hand) -->";
export const END = "<!-- everyday:end -->";
const ORIGIN = "https://openskydive.bot";
const UTM = "utm_source=github&utm_medium=readme";

const T = {
  en: {
    file: "README.md",
    h2: "Ten everyday Mac tasks, side by side",
    intro: (page, json) => `The [everyday benchmark on openskydive.bot](${page}) gives ten tasks people use to show off computer-use agents to three tools: OpenSkydive, Skydive (the computer use in OpenAI's ChatGPT app) and Freefall. Each tool got the same one-sentence instruction on camera: Skydive and Freefall once, OpenSkydive several times in its newest round, with its median take shown. An independent readback of the app's state decided pass or fail, never the tool's own answer (180 s cap). Every figure below comes from [everyday.json](${json}).`,
    ranked: (r) => r.map((t) => `**${t.name}** ${t.passes}/${t.total} passed (median ${t.median.toFixed(1)} s over its passes)`).join(" · "),
    th: ["Task"],
    unit: "s",
    pass: "✅", fail: "❌",
    gifs: "Each run below is a GIF of the real side-by-side recording, started together at the instruction and sped up as labelled; the last frame, with every tool's final result, is held at the end. Click a GIF for the task page with the readback; **HD video** opens the full recording at real speed.",
    speed: (k) => (k > 1 ? `${k}× speed` : "real speed"),
    asked: (n) => `Freefall would have asked a person ${n}×`,
    hd: "HD video", details: "Task page",
    alt: (title, line) => `${title}: OpenSkydive, Skydive and Freefall side by side. ${line}`,
  },
  "zh-CN": {
    file: "README.zh-CN.md",
    h2: "十个日常 Mac 任务横测",
    intro: (page, json) => `[openskydive.bot 上的日常任务横测](${page})：十个人们常拿来展示电脑操作 agent 的任务，交给三个工具：OpenSkydive、Skydive（OpenAI ChatGPT App 里的电脑操作）和 Freefall。每个工具收到同一句指令并录屏：Skydive 和 Freefall 各录一次，OpenSkydive 最新一轮每项录多次、展示中位数那次；是否通过由独立程序读回 App 的状态判断，工具自己说完成不算（上限 180 秒）。下面所有数字都来自 [everyday.json](${json})。`,
    ranked: (r) => r.map((t) => `**${t.name}** 通过 ${t.passes}/${t.total}（通过任务的中位用时 ${t.median.toFixed(1)} 秒）`).join(" · "),
    th: ["任务"],
    unit: "秒",
    pass: "✅", fail: "❌",
    gifs: "下面每一项都是真实并排录屏转成的 GIF，三个工具从指令结束同时开始，按标注倍速播放，最后停在显示全部结果的那一帧。点 GIF 打开带读回说明的任务页；**高清视频**是原速完整录屏。",
    speed: (k) => (k > 1 ? `${k} 倍速` : "原速"),
    asked: (n) => `Freefall 有 ${n} 步本该请人确认`,
    hd: "高清视频", details: "任务页",
    alt: (title, line) => `${title}：OpenSkydive、Skydive 和 Freefall 并排录屏。${line}`,
  },
  "zh-TW": {
    file: "README.zh-TW.md",
    h2: "十個日常 Mac 任務橫向評測",
    intro: (page, json) => `[openskydive.bot 上的日常任務評測](${page})：十個大家常拿來展示電腦操作 agent 的任務，交給三個工具：OpenSkydive、Skydive（OpenAI ChatGPT App 裡的電腦操作）與 Freefall。每個工具收到同一句指令並錄影：Skydive 與 Freefall 各錄一次，OpenSkydive 最新一輪每項錄多次、展示中位數那次；是否通過由獨立程式讀回 App 的狀態判斷，工具自己說完成不算（上限 180 秒）。下面所有數字都來自 [everyday.json](${json})。`,
    ranked: (r) => r.map((t) => `**${t.name}** 通過 ${t.passes}/${t.total}（通過任務的中位用時 ${t.median.toFixed(1)} 秒）`).join(" · "),
    th: ["任務"],
    unit: "秒",
    pass: "✅", fail: "❌",
    gifs: "下面每一項都是真實並排錄影轉成的 GIF，三個工具從指令結束同時開始，依標示倍速播放，最後停在顯示全部結果的那一格。點 GIF 開啟附讀回說明的任務頁；**高畫質影片**是原速完整錄影。",
    speed: (k) => (k > 1 ? `${k} 倍速` : "原速"),
    asked: (n) => `Freefall 有 ${n} 個步驟本該請人確認`,
    hd: "高畫質影片", details: "任務頁",
    alt: (title, line) => `${title}：OpenSkydive、Skydive 與 Freefall 並排錄影。${line}`,
  },
};
export const LANGS = Object.keys(T);
export const readmeFile = (lang) => T[lang].file;

const esc = (x) => String(x).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const pageUrl = (lang, id) => `${ORIGIN}/${EVERYDAY[lang].dir}benchmarks-everyday${id ? `-${id}` : ""}.html?${UTM}`;

// One cell per tool: ✅/❌ and the time label the videos show; a take marked Not applicable shows ➖ and its site label.
function cell(t, r, L) {
  if (!r) return "–";
  const meta = L.cellMeta && r.recorded_at ? ` · ${L.cellMeta(r)}` : "";
  const label = (r.time_label ?? `${r.seconds.toFixed(1)} s`).replace(/ s\b/, ` ${t.unit}`);
  if (r.not_applicable) return `➖ ${L.na} (v${r.not_applicable.since}+)`;
  return `${r.pass ? t.pass : t.fail} ${label}${meta}`;
}

// L: the page strings; bench/everyday-bar.js passes them with its overrides (L.readme: totals line, GIF text, older-video note).
export function render(lang, data, gifs, L = EVERYDAY[lang]) {
  const t = { ...T[lang], ...(L.readme ? { gifs: L.readme.gifs, intro: L.readme.intro } : {}) };
  const tools = data.tools.map((x) => x.id);
  const names = Object.fromEntries(tools.map((id) => [id, L.tool[id]]));
  const ranked = data.tools.map((x) => ({ name: names[x.id], passes: x.passes, total: x.total, median: x.median_pass_seconds }));
  const title = (s) => L.scen?.[s.id]?.[0] ?? s.title;
  const asked = (s) => data.results.find((r) => r.scenario_id === s.id && r.tool === "freefall")?.would_confirm_count;
  const out = [`## ${t.h2}`, "", t.intro(pageUrl(lang), data.json), "", L.readme ? L.readme.ranked(data.metrics) : t.ranked(ranked), "", ...(data.metrics?.na?.length ? [L.naNote({ na: data.metrics.na.map((x) => ({ ...x, name: names[x.tool], task: L.scen[x.id][0] })) }).trim(), ""] : [])];
  out.push(`| # | ${t.th[0]} | ${tools.map((id) => names[id]).join(" | ")} |`, `|---|---|${tools.map(() => "---").join("|")}|`);
  data.scenarios.forEach((s, i) => {
    const by = Object.fromEntries(s.results.map((r) => [r.tool, r]));
    out.push(`| ${i + 1} | [${title(s)}](${pageUrl(lang, s.id)})${s.older_video && L.olderTag ? ` ⚠️ ${L.olderTag}` : ""} | ${tools.map((id) => cell(t, by[id], L)).join(" | ")} |`);
  });
  out.push("", L.slowNotice, "", t.gifs, "");
  data.scenarios.forEach((s, i) => {
    const by = Object.fromEntries(s.results.map((r) => [r.tool, r]));
    const g = gifs[s.id];
    if (!g) throw new Error(`no GIF for ${s.id} in bench/results/readme-gifs.json: run bench/readme-gifs.js`);
    if (g.clip !== s.clip) throw new Error(`GIF for ${s.id} was made from ${g.clip}, everyday.json now has ${s.clip}: rerun bench/readme-gifs.js`);
    const line = tools.map((id) => `${names[id]} ${cell(t, by[id], L)}`).join(" · ");
    const n = asked(s);
    const meta = [line, n ? t.asked(n) : null, t.speed(g.speed)].filter(Boolean).join(" · ");
    out.push(`### ${i + 1}. ${title(s)}`, "", `> “${s.instruction}”`, "", ...(s.older_video && L.readme ? [`> ${L.readme.older(s)}`, ""] : []));
    out.push(`<p align="center"><a href="${pageUrl(lang, s.id)}"><img src="${g.url}" width="${g.width}" alt="${esc(t.alt(title(s), line))}"></a><br>`
      + `<sub>${esc(meta)} · <a href="${s.video_url}">${t.hd}</a> · <a href="${pageUrl(lang, s.id)}">${t.details}</a></sub></p>`, "");
  });
  return out.join("\n").trimEnd();
}

// Replace the block between the markers, or insert it before `before` the first time.
export function splice(src, body, before) {
  const i = src.indexOf(START), j = src.indexOf(END);
  const text = `${START}\n${body}\n${END}`;
  if (i >= 0 && j > i) return src.slice(0, i) + text + src.slice(j + END.length);
  if (!src.includes(before)) throw new Error(`README has neither the everyday markers nor the anchor "${before}"`);
  return src.replace(before, `${text}\n\n${before}`);
}
