#!/usr/bin/env node
// Cost and tokens per task on the everyday-tasks page (bench/site-everyday.js): what one task cost each
// OpenSkydive planner model, measured on the same scenarios with bench/cost/once.js (every model call's
// reported usage), priced by bench/cost/prices.js. Skydive and Freefall report no token counts, so their
// rows say how each is paid for instead of guessing a number.
//
//   node bench/site-everyday-cost.js <runs.jsonl> [more.jsonl] --label <label> [--label <label>] [--date YYYY-MM-DD]
//
// Writes bench/results/everyday-cost.json; site-everyday.js puts it into everyday.json (as `cost`) and the
// overview pages. Run alone, it also replaces the cost block of the pages and of everyday.json already
// generated, so the section can be refreshed without the raw takes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CNY_PER_CREDIT, HOSTED, costCny, hostedCredits } from "./cost/prices.js";
import { EVERYDAY } from "./site-strings-everyday.js";

const ROOT = new URL("../", import.meta.url).pathname;
export const COST_FILE = `${ROOT}bench/results/everyday-cost.json`;
// Planner providers on the bench service, in the order the table lists them.
const MODELS = [
  ["openskydive-cloud", "flare", "Mars-2.0 Flare", "hosted"], ["openskydive-cloud-ember", "ember", "Mars-1.8 Ember", "hosted"],
  ["openskydive-cloud-blaze", "blaze", "Mars-2.0 Blaze", "hosted"], ["ds-flash", null, "DeepSeek V4.1 Flash", "key"],
  ["gem-lite", null, "Gemini 3.5 Flash-Lite", "key"], ["doubao", null, "Doubao Seed 2.1 Pro", "key"],
];
export const SKYDIVE_FILE = `${ROOT}bench/results/everyday-skydive-quota.json`; // {measured, scenarios: {id: {before, after}}}, percent of the weekly limit
const SKYDIVE_WEEK_USD = 200 / 30 * 7; // founder 2026-12-21: the USD 200 plan, priced per week
const DEFAULT = "openskydive-cloud"; // the default planner (Mars-2.0 Flare)
// Freefall's model at Google's list price, read 2026-12-21 (introductory until 2026-12-31; USD 1.50 / 7.50 from 2027-01-01).
const FREEFALL_PRICE = { input_usd_per_m: 0.75, output_usd_per_m: 3.75, until: "2026-12-31", source: "https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.8" };
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); if (!s.length) return null; const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
const r1 = (x, n = 1) => (x == null ? null : Math.round(x * 10 ** n) / 10 ** n);

export function costData(rows, { date, labels }) {
  const ok = rows.filter((r) => !r.error && r.usage && labels.includes(r.label));
  const models = MODELS.map(([provider, hosted, name, pay]) => {
    const rs = ok.filter((r) => r.provider === provider);
    if (!rs.length) return null;
    const up = hosted ? HOSTED[hosted].upstream : rs[0].model;
    const per = rs.map((r) => ({ input: r.usage.input, cached: r.usage.cached, output: r.usage.output + (r.usage.reasoning ?? 0),
      credits: hosted ? hostedCredits(up, r.usage) : null, cny: hosted ? hostedCredits(up, r.usage) * CNY_PER_CREDIT : costCny(up, r.usage) }));
    const passes = rs.filter((r) => r.pass);
    return { provider, model: name, paid_by: pay, runs: rs.length, passes: passes.length, scenarios: [...new Set(rs.map((r) => r.scenario))].length,
      median_pass_seconds: r1(median(passes.map((r) => r.pass_ms / 1000))), mean_turns: r1(mean(rs.map((r) => r.turns ?? 0))),
      input_tokens: Math.round(mean(per.map((x) => x.input))), output_tokens: Math.round(mean(per.map((x) => x.output))),
      credits_per_task: r1(mean(per.filter((x) => x.credits != null).map((x) => x.credits))), cny_per_task: r1(mean(per.map((x) => x.cny)), 2) };
  }).filter(Boolean);
  const versions = [...new Set(ok.map((r) => r.version))];
  const sky = existsSync(SKYDIVE_FILE) ? JSON.parse(readFileSync(SKYDIVE_FILE, "utf8")) : null;
  const flare = ok.filter((r) => r.provider === DEFAULT);
  const scenarios = [...new Set(ok.map((r) => r.scenario))].sort().map((id) => {
    const rs = flare.filter((r) => r.scenario === id), q = sky?.scenarios?.[id];
    const used = q && q.before != null && q.after != null ? r1(q.after - q.before, 2) : null;
    return { id, openskydive: rs.length ? { model: "Mars-2.0 Flare", runs: rs.length, passes: rs.filter((r) => r.pass).length,
      input_tokens: Math.round(mean(rs.map((r) => r.usage.input))), output_tokens: Math.round(mean(rs.map((r) => r.usage.output + (r.usage.reasoning ?? 0)))),
      credits: r1(mean(rs.map((r) => hostedCredits(HOSTED.flare.upstream, r.usage)))), cny: r1(mean(rs.map((r) => hostedCredits(HOSTED.flare.upstream, r.usage) * CNY_PER_CREDIT)), 2) } : null,
      skydive: used == null ? { status: "pending" } : { status: "estimated", weekly_percent_used: used, usd: r1(used / 100 * SKYDIVE_WEEK_USD, 2) },
      freefall: { status: "unavailable" } };
  });
  return { schema: "openskydive-everyday-cost/1", measured: date, versions, labels, scenarios: scenarios.map((x) => x.id), models, per_scenario: scenarios,
    skydive: { plan: "ChatGPT Pro, USD 200 a month", week_usd: r1(SKYDIVE_WEEK_USD, 1), method: "Skydive's weekly usage percentage in ChatGPT's settings, read before and after each task; the difference times USD 200 / 30 days x 7 days. An estimate: OpenAI publishes no token counts for Skydive.", measured: sky?.measured ?? null },
    freefall: { model: "gemini-3.8-flash", tokens: "unavailable", price: FREEFALL_PRICE },
    method: "Each run is one task given to OpenSkydive's built-in planner through POST /agent on a spare service, judged by the scenario's readback; tokens are the usage every model call reported (planner turns and the answer check). Hosted models are priced in credits at list price x3 with cached tokens billed in full (as billed today), shown in CNY at the Starter rate; own-key models at the vendor's list price.",
    others: { skydive: "chatgpt-plan", freefall: "own-gemini-key" } };
}

const T = {
  en: { h: "Cost and tokens per task", sub: (c) => `OpenSkydive with each planner model on the same tasks (${c.scenarios.length} scenarios, ${c.models.reduce((a, m) => a + m.runs, 0)} runs, build ${c.versions.join(", ")}, measured ${c.measured}). Tokens and cost are means per task over all runs, passed or not.`,
    th: ["Planner model", "Paid by", "Passed", "Median time of passes", "Turns", "Input tokens", "Output tokens", "Cost per task"], hosted: "OpenSkydive credits", key: "your own API key",
    cost: (m) => (m.credits_per_task != null ? `${m.credits_per_task} credits (¥${m.cny_per_task})` : `¥${m.cny_per_task}`),
    others: "Skydive and Freefall do not report tokens per task, so no number is given for them: Skydive runs on a ChatGPT plan; Freefall calls gemini-3.8-flash with the user's own Gemini key.", s: " s", method: "How it was measured: " },
  "zh-CN": { h: "每次任务的成本和 Token", sub: (c) => `同一批任务上，OpenSkydive 换用各个规划模型（${c.scenarios.length} 个场景，共 ${c.models.reduce((a, m) => a + m.runs, 0)} 次运行，版本 ${c.versions.join("、")}，测于 ${c.measured}）。Token 和成本是全部运行（不论通过与否）的每任务平均值。`,
    th: ["规划模型", "付费方式", "通过", "通过用时中位数", "轮次", "输入 Token", "输出 Token", "每任务成本"], hosted: "OpenSkydive 额度", key: "自带 API Key",
    cost: (m) => (m.credits_per_task != null ? `${m.credits_per_task} 额度（¥${m.cny_per_task}）` : `¥${m.cny_per_task}`),
    others: "Skydive 和 Freefall 不报告每次任务的 Token，所以这里不给数字：Skydive 走 ChatGPT 订阅；Freefall 用用户自己的 Gemini Key 调用 gemini-3.8-flash。", s: " 秒", method: "测量方法：" },
  "zh-TW": { h: "每次任務的成本與 Token", sub: (c) => `同一批任務上，OpenSkydive 換用各個規劃模型（${c.scenarios.length} 個情境，共 ${c.models.reduce((a, m) => a + m.runs, 0)} 次執行，版本 ${c.versions.join("、")}，測於 ${c.measured}）。Token 與成本是全部執行（無論通過與否）的每任務平均值。`,
    th: ["規劃模型", "付費方式", "通過", "通過用時中位數", "輪次", "輸入 Token", "輸出 Token", "每任務成本"], hosted: "OpenSkydive 額度", key: "自備 API 金鑰",
    cost: (m) => (m.credits_per_task != null ? `${m.credits_per_task} 額度（¥${m.cny_per_task}）` : `¥${m.cny_per_task}`),
    others: "Skydive 與 Freefall 不回報每次任務的 Token，所以這裡不給數字：Skydive 使用 ChatGPT 訂閱；Freefall 以使用者自己的 Gemini 金鑰呼叫 gemini-3.8-flash。", s: " 秒", method: "量測方法：" },
};
const PER = {
  en: { h: "Cost per task: OpenSkydive, Skydive and Freefall", th: ["Task", "OpenSkydive (Mars-2.0 Flare), measured", "Skydive, estimated", "Freefall"],
    osd: (o) => `${o.credits} credits (¥${o.cny}) · ${o.input_tokens.toLocaleString("en-US")} in / ${o.output_tokens.toLocaleString("en-US")} out tokens`,
    sky: (k) => (k.status === "pending" ? "pending measurement" : `≈ ${k.usd} (${k.weekly_percent_used}% of a week)`), ff: "tokens unavailable",
    note: (c) => `Skydive is an estimate: OpenAI publishes no token counts for it, so each task's cost is the weekly usage percentage ChatGPT's settings show, read before and after the task, times the week's share of the ${c.skydive.plan} plan (USD 200 / 30 days × 7 days ≈ USD ${c.skydive.week_usd}). Freefall keeps no token count; its model, ${c.freefall.model}, lists at USD ${c.freefall.price.input_usd_per_m} per million input and USD ${c.freefall.price.output_usd_per_m} per million output tokens (introductory price until ${c.freefall.price.until}).` },
  "zh-CN": { h: "每次任务成本：OpenSkydive、Skydive 与 Freefall", th: ["任务", "OpenSkydive（Mars-2.0 Flare），实测", "Skydive，估算", "Freefall"],
    osd: (o) => `${o.credits} 额度（¥${o.cny}）· 输入 ${o.input_tokens.toLocaleString("en-US")} / 输出 ${o.output_tokens.toLocaleString("en-US")} Token`,
    sky: (k) => (k.status === "pending" ? "待测" : `约 ${k.usd}（周额度 ${k.weekly_percent_used}%）`), ff: "无法取得 Token",
    note: (c) => `Skydive 为估算：OpenAI 不公开它的 Token，所以每个任务的成本 = 任务前后在 ChatGPT 设置里读到的 Skydive 周额度已用百分比之差 × 每周费用（ChatGPT Pro 套餐 200 美元/月，200 ÷ 30 天 × 7 天 ≈ ${c.skydive.week_usd} 美元/周）。Freefall 不记录 Token；它用的模型 ${c.freefall.model} 公开单价为每百万输入 Token ${c.freefall.price.input_usd_per_m} 美元、每百万输出 Token ${c.freefall.price.output_usd_per_m} 美元（优惠价，至 ${c.freefall.price.until}）。` },
  "zh-TW": { h: "每次任務成本：OpenSkydive、Skydive 與 Freefall", th: ["任務", "OpenSkydive（Mars-2.0 Flare），實測", "Skydive，估算", "Freefall"],
    osd: (o) => `${o.credits} 額度（¥${o.cny}）· 輸入 ${o.input_tokens.toLocaleString("en-US")} / 輸出 ${o.output_tokens.toLocaleString("en-US")} Token`,
    sky: (k) => (k.status === "pending" ? "待測" : `約 ${k.usd}（週額度 ${k.weekly_percent_used}%）`), ff: "無法取得 Token",
    note: (c) => `Skydive 為估算：OpenAI 不公開它的 Token，所以每個任務的成本 = 任務前後在 ChatGPT 設定裡讀到的 Skydive 週額度已用百分比之差 × 每週費用（ChatGPT Pro 方案每月 200 美元，200 ÷ 30 天 × 7 天 ≈ ${c.skydive.week_usd} 美元/週）。Freefall 不記錄 Token；它使用的模型 ${c.freefall.model} 公開單價為每百萬輸入 Token ${c.freefall.price.input_usd_per_m} 美元、每百萬輸出 Token ${c.freefall.price.output_usd_per_m} 美元（優惠價，至 ${c.freefall.price.until}）。` },
};
const METHOD_I18N = {
  "zh-CN": "每次运行是把一个任务通过 POST /agent 交给备用服务上的 OpenSkydive 内置规划器，由场景自己的读回判定；Token 是每次模型调用（规划轮次和答案检查）报告的用量。托管模型按额度计价（列表价 ×3，缓存 Token 按全价计，与当前计费一致），按 Starter 价折成人民币；自带 Key 的模型按厂商列表价。",
  "zh-TW": "每次執行是把一個任務透過 POST /agent 交給備用服務上的 OpenSkydive 內建規劃器，由情境自己的讀回判定；Token 是每次模型呼叫（規劃輪次與答案檢查）回報的用量。託管模型以額度計價（牌價 ×3，快取 Token 以全價計，與目前計費一致），按 Starter 價折成人民幣；自備金鑰的模型依廠商牌價。",
};
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const START = "<!-- everyday-cost:start (bench/site-everyday-cost.js) -->", END = "<!-- everyday-cost:end -->";
// The section for one page language (L.lang: en, zh-CN, zh-TW), or "" without data.
export function costSection(lang, c) {
  if (!c?.models?.length) return "";
  const t = T[lang] ?? T.en;
  const rows = c.models.map((m) => `          <tr><th>${esc(m.model)}</th><td>${esc(m.paid_by === "hosted" ? t.hosted : t.key)}</td><td>${m.passes}/${m.runs}</td><td>${m.median_pass_seconds == null ? "–" : `${m.median_pass_seconds.toFixed(1)}${t.s}`}</td><td>${m.mean_turns}</td><td>${m.input_tokens.toLocaleString("en-US")}</td><td>${m.output_tokens.toLocaleString("en-US")}</td><td style="white-space: nowrap">${esc(t.cost(m))}</td></tr>`);
  return `${START}
      <h2 style="margin-top: 56px" id="cost">${esc(t.h)}</h2>
      <p class="chart-sub">${esc(t.sub(c))}</p>
      <div style="overflow-x: auto"><table class="chart-table" style="min-width: 760px"><thead><tr>${t.th.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
${rows.join("\n")}
      </tbody></table></div>
${perTask(lang, c)}
      <p class="note">${esc(t.method)}${esc(METHOD_I18N[lang] ?? c.method)}</p>
${END}`;
}

// The per-task table: OpenSkydive measured, Skydive estimated from its weekly quota, Freefall without tokens.
function perTask(lang, c) {
  if (!c.per_scenario?.length) return `      <p class="note">${esc((T[lang] ?? T.en).others)}</p>`;
  const p = PER[lang] ?? PER.en, names = Object.values(EVERYDAY).find((L) => L.lang === lang)?.scen ?? {};
  const rows = c.per_scenario.map((x) => `          <tr><th>${esc(names[x.id]?.[0] ?? x.id)}</th><td>${x.openskydive ? esc(p.osd(x.openskydive)) : "–"}</td><td>${esc(p.sky(x.skydive))}</td><td>${esc(p.ff)}</td></tr>`);
  return `      <h3 id="cost-per-task">${esc(p.h)}</h3>
      <div style="overflow-x: auto"><table class="chart-table" style="min-width: 760px"><thead><tr>${p.th.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>
${rows.join("\n")}
      </tbody></table></div>
      <p class="note">${esc(p.note(c))}</p>`;
}

export const loadCost = () => (existsSync(COST_FILE) ? JSON.parse(readFileSync(COST_FILE, "utf8")) : null);

// Put the section into a generated overview page: replace the block, or insert it before the videos heading.
export function inject(html, lang, c) {
  const body = costSection(lang, c);
  const i = html.indexOf(START), j = html.indexOf(END);
  if (i >= 0 && j > i) return html.slice(0, i) + body + html.slice(j + END.length);
  const at = html.indexOf('      <h2 style="margin-top: 56px" id="videos">');
  if (at < 0) throw new Error("no videos heading to put the cost section before");
  return `${html.slice(0, at)}${body}\n${html.slice(at)}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const labels = args.flatMap((a, i) => (args[i - 1] === "--label" ? [a] : []));
  const date = args[args.indexOf("--date") + 1] && args.includes("--date") ? args[args.indexOf("--date") + 1] : new Date().toISOString().slice(0, 10);
  const files = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const rows = files.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const c = costData(rows, { date, labels });
  writeFileSync(COST_FILE, `${JSON.stringify(c, null, 1)}\n`);
  for (const [dir, lang] of [["", "en"], ["zh-CN/", "zh-CN"], ["zh-TW/", "zh-TW"]]) {
    const f = `${ROOT}site/${dir}benchmarks-everyday.html`;
    writeFileSync(f, inject(readFileSync(f, "utf8"), lang, c));
  }
  for (const f of [`${ROOT}bench/results/everyday.json`, `${ROOT}site/benchmarks/everyday.json`]) {
    const d = JSON.parse(readFileSync(f, "utf8"));
    d.cost = c;
    writeFileSync(f, `${JSON.stringify(d, null, 1)}\n`);
  }
  console.log(`cost: ${c.models.map((m) => `${m.model} ${m.passes}/${m.runs} ${m.credits_per_task ?? ""} ¥${m.cny_per_task}`).join("; ")}`);
}
