# How long does ¥10 / US$1 last?

> Measured 2026-12-23 with `bench/cost`: every model except Mars-Live on the same OpenSkydive 0.1.39 service (method at the end).
> Figures are about ±20 %: they depend on the task, how many steps it takes and how big the app's window is.

"Active minute" means a minute in which the agent is working on a task (thinking, clicking, typing). Time with
OpenSkydive open and idle costs nothing.

## Free routes

- **Your own agent over MCP** (Claude Code, Codex, any MCP client): free on every plan, uses no credits.
- **Local models** (Ollama, LM Studio, your own server): free.

## Hosted Mars models (plan credits)

Plans give free credits every month; a top-up buys more. Figures below use production cached-rate billing and
the Starter plan's price (¥12.9 / US$1.9 for 300 credits).

| Model | ¥10 lasts about | US$1 lasts about | One everyday task | Tasks done (our test) |
|---|---|---|---|---|
| Mars-1.8 Ember | 20–30 min | 15–20 min | ~1.2 credits | 9/10 |
| Mars-2.0 Flare | 11–17 min | 7.5–11 min | ~4.6 credits | 10/10 |
| Mars-2.0 Blaze | 5.5–8 min | 3.5–5.5 min | ~9.8 credits | 10/10 |
| Mars-Live (live video) | ~3 min | ~2 min | ~5 credits | not re-measured |

## Your own API key (you pay the provider directly)

| Provider and model | ¥10 lasts about | US$1 lasts about | One everyday task | Tasks done (our test) |
|---|---|---|---|---|
| DeepSeek V4.1 Flash (`deepseek-flash`) | 75–110 min | 50–75 min | ~¥0.02 | 10/10 |
| Doubao Seed 2.1 Lite (`doubao-seed-2-1-lite-260915`) | 80–120 min | 50–80 min | ~¥0.02 | 10/10 |
| Doubao Seed 2.2 Turbo (`doubao-seed-2-2-turbo-261215`) | 60–85 min | 40–60 min | ~¥0.04 | 10/10 |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | 65–95 min | 45–65 min | ~¥0.02 | 10/10 |
| Doubao Seed 2.1 Pro (`doubao-seed-2-1-pro-260915`) | 30–45 min | 20–30 min | ~¥0.05 | 10/10 |

DeepSeek charges half outside its peak hours (UTC 01:00–04:00 and 06:00–10:00 on weekdays), so its figures
double then. A model that finished fewer than 70 % of the test tasks gets no time figure: a cheap run that does
not finish the task is not cheap.

---

# ¥10 / US$1 大约能用多久？

> 2026-12-23 用 `bench/cost` 实测：除 Mars-Live 外，全部模型跑在同一版 OpenSkydive 0.1.39 服务上（方法见文末）。
> 数字约 ±20%，取决于任务本身、需要几步和应用窗口大小。

"活跃分钟"指智能体正在执行任务（思考、点击、输入）的分钟数。打开 OpenSkydive 但不使用不花钱。

## 免费方式

- **通过 MCP 接入你自己的智能体**（Claude Code、Codex 或任何 MCP 客户端）：所有套餐都免费，不消耗积分。
- **本地模型**（Ollama、LM Studio、自己的服务器）：免费。

## Mars 托管模型（套餐积分）

套餐每月赠送积分，用完可以充值。下表按生产缓存计费与 Starter 套餐价格（¥12.9 / US$1.9 含 300 积分）折算。

| 模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| Mars-1.8 Ember | 20–30 分钟 | 15–20 分钟 | 约 1.2 积分 | 9/10 |
| Mars-2.0 Flare | 11–17 分钟 | 7.5–11 分钟 | 约 4.6 积分 | 10/10 |
| Mars-2.0 Blaze | 5.5–8 分钟 | 3.5–5.5 分钟 | 约 9.8 积分 | 10/10 |
| Mars-Live（实时视频） | 约 3 分钟 | 约 2 分钟 | 约 5 积分 | 未重测 |

## 自带 API Key（费用直接付给模型服务商）

| 服务商和模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| DeepSeek V4.1 Flash（`deepseek-flash`） | 75–110 分钟 | 50–75 分钟 | 约 ¥0.02 | 10/10 |
| 豆包 Seed 2.1 Lite（`doubao-seed-2-1-lite-260915`） | 80–120 分钟 | 50–80 分钟 | 约 ¥0.02 | 10/10 |
| 豆包 Seed 2.2 Turbo（`doubao-seed-2-2-turbo-261215`） | 60–85 分钟 | 40–60 分钟 | 约 ¥0.04 | 10/10 |
| Gemini 3.5 Flash-Lite（`gemini-3.5-flash-lite`） | 65–95 分钟 | 45–65 分钟 | 约 ¥0.02 | 10/10 |
| 豆包 Seed 2.1 Pro（`doubao-seed-2-1-pro-260915`） | 30–45 分钟 | 20–30 分钟 | 约 ¥0.05 | 10/10 |

DeepSeek 非高峰时段（工作日 UTC 01:00–04:00 和 06:00–10:00 以外）半价，此时可用时间翻倍。完成率低于 70% 的模型不给时长：便宜但完不成任务，并不便宜。

---

## Method

- Five everyday tasks from `bench/compare-video/scenarios/` (Calculator, a reminder, renaming five files, 2048,
  an HTML page in TextEdit), each run twice per model, model order rotated, apps quit between runs.
  A task counts as done only when the app's own state shows it (`readback`), never on the model's word.
- Tokens come from each model's streamed usage report (`stream_options.include_usage`), per run. Thinking tokens
  count as output, also where the provider reports them only in the total (Gemini).
- Active minutes leave out failed calls, the waits before their retries and requests that hung for over 20 s
  (`bench/cost/outage.js`): that time uses no tokens. Runs in which the test app itself hung were repeated.
- Hosted rows call the same upstream model directly with the hosted gateway's settings, not through the gateway.
- Prices are the providers' official list prices read on 2026-12-20 (`bench/cost/prices.js`, sources there);
  USD/CNY 6.70. Hosted credits follow production billing since 2026-12-21 (list price × 3 with cached input
  billed at the cached rate; Starter ¥12.9 / US$1.9 = 300 credits).
- Rebuild the table: `node bench/cost/summary.js --in runs.jsonl` then
  `node bench/cost/table.js --in runs-summary.json --label <label>`.
