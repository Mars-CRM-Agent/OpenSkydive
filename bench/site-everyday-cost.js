// The "Cost per task" section of the everyday-tasks overview pages and everyday.md, from
// bench/results/everyday-cost.json (bench/everyday-cost.js). Text in en, zh-CN and zh-TW; every number
// comes from the data. render() rewrites everyday.json/.md and the three overview pages from the
// published dataset, so the section can be refreshed without the round's raw takes.
import { readFileSync, writeFileSync } from "node:fs";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (x) => Number(x).toLocaleString("en-US");
const usd = (x) => `US$${x < 0.1 ? x.toFixed(3) : x.toFixed(2)}`;
const pct = (x) => `${x < 1 ? x.toFixed(2) : x.toFixed(1)}%`;

const T = {
  en: {
    h: "Cost per task", th: ["Task", "OpenSkydive: credits", "≈ US$", "Input tokens (cached)", "Output tokens", "Model calls", "Skydive: share of weekly limit (≈ US$)"],
    sub: (o) => `What each task cost. OpenSkydive ${o.version}, ${o.model}: the median of its ${o.takes_per_task} takes per task, by credits; Freefall: not measured.`,
    mean: "Mean per task", total: "All 10 tasks", na: "not measured", avg: "batch average",
    osd: (o) => `OpenSkydive tokens are what each model call reported in the run's local trace (input includes cached input; output includes reasoning). Credits follow production billing: the hosted model's list price ×3, cached input at the cached rate. US$ at the Starter price (US$${o.plan.usd} for ${o.plan.credits} credits, ${(o.usd_per_credit * 100).toFixed(2)} cents a credit). A take stops the run once the readback passes, so the planner's closing "done" call (about one more call the size of its last one) is not counted.`,
    sky: (s) => (s.status === "measured"
      ? `Skydive shows no tokens; its cost is its share of the ChatGPT Pro weekly limit (shared by ChatGPT and Codex), read in whole percent before and after ${s.batches.filter((b) => b.valid).length} batch(es) of ${s.tasks} tasks with nothing else on the account, valued at US$200 a month / 4.28 weeks = US$${(s.usd_per_weekly_point * 100).toFixed(1)} per week. ${s.points} points over ${s.tasks} tasks: ${pct(s.estimate.weekly_percent)} a task (range ${pct(s.low.weekly_percent)}–${pct(s.high.weekly_percent)} for the rounding of the readings), ≈ ${usd(s.estimate.usd)} (${usd(s.low.usd)}–${usd(s.high.usd)}). This is an average over the batch, not a per-task reading.`
      : `Skydive shows no tokens; its cost is measured as its share of the ChatGPT Pro weekly limit (US$200 a month / 4.28 weeks ≈ US$46.7 a week). Not measured yet${s.reason?.en ? `: ${s.reason.en}` : "."}`),
    ff: "Freefall keeps no token counts in its logs and bills the user's own Gemini key, so its cost is not measured.",
  },
  "zh-CN": {
    h: "每个任务的成本", th: ["任务", "OpenSkydive：积分", "≈ 美元", "输入 Token（其中缓存）", "输出 Token", "模型调用", "Skydive：占周额度（≈ 美元）"],
    sub: (o) => `每个任务花了多少。OpenSkydive ${o.version}，${o.model}：每个任务 ${o.takes_per_task} 次 take 中按积分取中位数；Freefall 未测。`,
    mean: "每任务平均", total: "10 个任务合计", na: "未测", avg: "批次平均",
    osd: (o) => `OpenSkydive 的 Token 取自运行本地 trace 里每次模型调用上报的用量（输入含缓存输入，输出含推理）。积分按生产计费：托管模型牌价 ×3，缓存输入按缓存价。美元按 Starter 价折算（US$${o.plan.usd} 买 ${o.plan.credits} 积分，每积分 ${(o.usd_per_credit * 100).toFixed(2)} 美分）。读回一通过 take 就停止运行，所以规划器最后报告“完成”的那次调用（约再多一次、大小与上一次相当）没有计入。`,
    sky: (s) => (s.status === "measured"
      ? `Skydive 不显示 Token；它的成本按占 ChatGPT Pro 周额度（ChatGPT 与 Codex 共用）的比例计：在账号无其他使用时，于 ${s.batches.filter((b) => b.valid).length} 批共 ${s.tasks} 个任务前后读取整数百分比，按每月 200 美元 / 4.28 周 = 每周 ${(s.usd_per_weekly_point * 100).toFixed(1)} 美元折算。${s.tasks} 个任务共 ${s.points} 个百分点：每任务 ${pct(s.estimate.weekly_percent)}（考虑读数取整，范围 ${pct(s.low.weekly_percent)}–${pct(s.high.weekly_percent)}），约 ${usd(s.estimate.usd)}（${usd(s.low.usd)}–${usd(s.high.usd)}）。这是批次平均，不是逐个任务的读数。`
      : `Skydive 不显示 Token；它的成本按占 ChatGPT Pro 周额度的比例计（每月 200 美元 / 4.28 周 ≈ 每周 46.7 美元）。尚未测得${s.reason?.["zh-CN"] ? `：${s.reason["zh-CN"]}` : "。"}`),
    ff: "Freefall 的日志不记录 Token，且用用户自己的 Gemini Key 计费，所以未测成本。",
  },
  "zh-TW": {
    h: "每個任務的成本", th: ["任務", "OpenSkydive：點數", "≈ 美元", "輸入 Token（其中快取）", "輸出 Token", "模型呼叫", "Skydive：占每週額度（≈ 美元）"],
    sub: (o) => `每個任務花了多少。OpenSkydive ${o.version}，${o.model}：每個任務 ${o.takes_per_task} 次 take 中依點數取中位數；Freefall 未測。`,
    mean: "每任務平均", total: "10 個任務合計", na: "未測", avg: "批次平均",
    osd: (o) => `OpenSkydive 的 Token 取自執行本機 trace 中每次模型呼叫回報的用量（輸入含快取輸入，輸出含推理）。點數依正式環境計費：託管模型牌價 ×3，快取輸入以快取價計。美元依 Starter 價換算（US$${o.plan.usd} 買 ${o.plan.credits} 點數，每點 ${(o.usd_per_credit * 100).toFixed(2)} 美分）。讀回一通過 take 就停止執行，所以規劃器最後回報「完成」的那次呼叫（約再多一次、大小與上一次相當）沒有計入。`,
    sky: (s) => (s.status === "measured"
      ? `Skydive 不顯示 Token；它的成本依占 ChatGPT Pro 每週額度（ChatGPT 與 Codex 共用）的比例計：在帳號無其他使用時，於 ${s.batches.filter((b) => b.valid).length} 批共 ${s.tasks} 個任務前後讀取整數百分比，依每月 200 美元 / 4.28 週 = 每週 ${(s.usd_per_weekly_point * 100).toFixed(1)} 美元換算。${s.tasks} 個任務共 ${s.points} 個百分點：每任務 ${pct(s.estimate.weekly_percent)}（考量讀數取整，範圍 ${pct(s.low.weekly_percent)}–${pct(s.high.weekly_percent)}），約 ${usd(s.estimate.usd)}（${usd(s.low.usd)}–${usd(s.high.usd)}）。這是批次平均，不是逐個任務的讀數。`
      : `Skydive 不顯示 Token；它的成本依占 ChatGPT Pro 每週額度的比例計（每月 200 美元 / 4.28 週 ≈ 每週 46.7 美元）。尚未測得${s.reason?.["zh-TW"] ? `：${s.reason["zh-TW"]}` : "。"}`),
    ff: "Freefall 的日誌不記錄 Token，且以使用者自己的 Gemini 金鑰計費，所以未測成本。",
  },
};

const skyCell = (t, s) => (s.status !== "measured" ? t.na : `${pct(s.estimate.weekly_percent)} (${usd(s.estimate.usd)}), ${t.avg}`);

/** The section for one overview page (L: a language of site-strings-everyday.js), or "" without cost data. */
export function costSection(L, d) {
  const c = d.cost, t = T[L.lang] ?? T.en;
  if (!c?.osd?.tasks?.length) return "";
  const o = { ...c.osd, plan: c.osd.price.starter, usd_per_credit: c.osd.price.usd_per_credit };
  const row = (s) => { const m = c.osd.tasks.find((x) => x.id === s.id)?.median;
    return `          <tr><th><a href="/${L.dir}benchmarks-everyday-${s.id}.html">${esc(L.scen[s.id][0])}</a></th>${m ? `<td>${m.credits.toFixed(2)}</td><td>${usd(m.usd)}</td><td>${n(m.input)} (${n(m.cached)})</td><td>${n(m.output)}</td><td>${m.requests}</td>` : `<td colspan="5">${esc(t.na)}</td>`}<td>${esc(skyCell(t, c.skydive))}</td></tr>`; };
  const foot = (label, x) => `          <tr><th>${esc(label)}</th><td><b>${x.credits}</b></td><td><b>${usd(x.usd)}</b></td><td colspan="3"></td><td></td></tr>`;
  return `      <h2 style="margin-top: 56px" id="cost">${esc(t.h)}</h2>
      <p class="chart-sub">${esc(t.sub(c.osd))}</p>
      <div style="overflow-x: auto"><table class="chart-table" style="min-width: 860px"><thead><tr>${t.th.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
${d.scenarios.map(row).join("\n")}
${foot(t.mean, c.osd.mean_per_task)}
${foot(t.total, c.osd.total)}
      </tbody></table></div>
      <p class="note">${esc(t.osd(o))}</p>
      <p class="note">${esc(t.sky(c.skydive))}</p>
      <p class="note">${esc(t.ff)}</p>`;
}

/** The same section for everyday.md (English). */
export function costMarkdown(d) {
  const c = d.cost, t = T.en;
  if (!c?.osd?.tasks?.length) return [];
  const o = { ...c.osd, plan: c.osd.price.starter, usd_per_credit: c.osd.price.usd_per_credit };
  return ["## Cost per task", "", t.sub(c.osd), "", `| ${t.th.join(" | ")} |`, `|${t.th.map(() => "---").join("|")}|`,
    ...d.scenarios.map((s) => { const m = c.osd.tasks.find((x) => x.id === s.id)?.median;
      return `| ${s.title} | ${m ? `${m.credits.toFixed(2)} | ${usd(m.usd)} | ${n(m.input)} (${n(m.cached)}) | ${n(m.output)} | ${m.requests}` : "– | – | – | – | –"} | ${skyCell(t, c.skydive)} |`; }),
    `| ${t.mean} | ${c.osd.mean_per_task.credits} | ${usd(c.osd.mean_per_task.usd)} | | | | |`, `| ${t.total} | ${c.osd.total.credits} | ${usd(c.osd.total.usd)} | | | | |`, "",
    `- ${t.osd(o)}`, `- ${t.sky(c.skydive)}`, `- ${t.ff}`, ""];
}

// everyday.json (both copies), everyday.md and the three overview pages, from the published dataset plus `c`.
export async function render(c) {
  const ROOT = new URL("../", import.meta.url).pathname, SITE = `${ROOT}site/`;
  const { EVERYDAY } = await import("./site-strings-everyday.js");
  const { markdown, overviewPage } = await import("./site-everyday-page.js");
  const { PAGE } = await import("./site-everyday.js");
  const d = JSON.parse(readFileSync(`${ROOT}bench/results/everyday.json`, "utf8"));
  d.cost = c;
  const json = `${JSON.stringify(d, null, 1)}\n`;
  writeFileSync(`${ROOT}bench/results/everyday.json`, json);
  writeFileSync(`${SITE}benchmarks/everyday.json`, json);
  writeFileSync(`${SITE}benchmarks/everyday.md`, markdown(d));
  for (const L of Object.values(EVERYDAY)) writeFileSync(`${SITE}${L.dir}${PAGE}`, overviewPage(L, d, SITE));
  console.log("wrote everyday.json/.md and 3 overview pages with the cost section");
}
