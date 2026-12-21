# How long does ¥10 / US$1 last? (draft)

> **Draft, not published.** Copy for the pricing page, README and FAQ waits for the founder's confirmation.
> Measured 2026-12-20/21 with `bench/cost` (method at the end). Figures are about ±20 %: they depend on the task,
> how many steps it takes and how big the app's window is.

"Active minute" means a minute in which the agent is working on a task (thinking, clicking, typing). Time with
OpenSkydive open and idle costs nothing.

## Free routes

- **Your own agent over MCP** (Claude Code, Codex, any MCP client): free on every plan, uses no credits.
- **Local models** (Ollama, LM Studio, your own server): free.

## Hosted Mars models (plan credits)

Plans give free credits every month; a top-up buys more. Figures below use the Starter plan's price (¥12.9 /
US$1.9).

| Model | ¥10 lasts about | US$1 lasts about | One everyday task | Tasks done (our test) |
|---|---|---|---|---|
| Mars-1.8 Ember | 12–18 min | 8–12 min | ~8 credits | 8/10 |
| Mars-2.0 Flare | 3–4 min | 2–3 min | ~32 credits | 9/9 |
| Mars-2.0 Blaze | 2–3 min | 1.5–2 min | ~63 credits | 9/9 |
| Mars-Live (live video) | ~2 min | ~1.4 min | ~5 credits | not re-measured |

## Your own API key (you pay the provider directly)

| Provider and model | ¥10 lasts about | US$1 lasts about | One everyday task | Tasks done (our test) |
|---|---|---|---|---|
| DeepSeek V4.1 Flash (`deepseek-flash`) | 80–120 min | 55–80 min | ~¥0.13 | 7/9 |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | 45–65 min | 30–45 min | ~¥0.21 | 14/20 |
| Doubao Seed 2.1 Pro (`doubao-seed-2-1-pro-260915`) | 25–35 min | 15–25 min | ~¥0.82 | 8/10 |

DeepSeek charges half outside its peak hours (UTC 01:00–04:00 and 06:00–10:00 on weekdays), so its figures
double then. A model that finished fewer than 70 % of the test tasks gets no time figure: a cheap run that does
not finish the task is not cheap.

---

# ¥10 / US$1 大约能用多久？（草稿）

> **草稿，未发布。** 定价页、README 和常见问题的文案等创始人确认后再上线。
> 2026-12-20/21 用 `bench/cost` 实测（方法见文末）。数字约 ±20%，取决于任务本身、需要几步和应用窗口大小。

"活跃分钟"指智能体正在执行任务（思考、点击、输入）的分钟数。打开 OpenSkydive 但不使用不花钱。

## 免费方式

- **通过 MCP 接入你自己的智能体**（Claude Code、Codex 或任何 MCP 客户端）：所有套餐都免费，不消耗积分。
- **本地模型**（Ollama、LM Studio、自己的服务器）：免费。

## Mars 托管模型（套餐积分）

套餐每月赠送积分，用完可以充值。下表按 Starter 套餐价格（¥12.9 / US$1.9）折算。

| 模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| Mars-1.8 Ember | 12–18 分钟 | 8–12 分钟 | 约 8 积分 | 8/10 |
| Mars-2.0 Flare | 3–4 分钟 | 2–3 分钟 | 约 32 积分 | 9/9 |
| Mars-2.0 Blaze | 2–3 分钟 | 1.5–2 分钟 | 约 63 积分 | 9/9 |
| Mars-Live（实时视频） | 约 2 分钟 | 约 1.4 分钟 | 约 5 积分 | 未重测 |

## 自带 API Key（费用直接付给模型服务商）

| 服务商和模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| DeepSeek V4.1 Flash（`deepseek-flash`） | 80–120 分钟 | 55–80 分钟 | 约 ¥0.13 | 7/9 |
| Gemini 3.5 Flash-Lite（`gemini-3.5-flash-lite`） | 45–65 分钟 | 30–45 分钟 | 约 ¥0.21 | 14/20 |
| 豆包 Seed 2.1 Pro（`doubao-seed-2-1-pro-260915`） | 25–35 分钟 | 15–25 分钟 | 约 ¥0.82 | 8/10 |

DeepSeek 非高峰时段（工作日 UTC 01:00–04:00 和 06:00–10:00 以外）半价，此时可用时间翻倍。完成率低于 70% 的模型不给时长：便宜但完不成任务，并不便宜。

---

## Method

- Five everyday tasks from `bench/compare-video/scenarios/` (Calculator, a reminder, renaming five files, 2048,
  an HTML page in TextEdit), each run 2–4 times per model, model order rotated, apps quit between runs.
  A task counts as done only when the app's own state shows it (`readback`), never on the model's word.
- Tokens come from each model's streamed usage report (`stream_options.include_usage`), per run.
- Prices are the providers' official list prices read on 2026-12-20 (`bench/cost/prices.js`, sources there);
  USD/CNY 6.70. Hosted credits follow the current billing (list price × 3).
- Rebuild the table: `node bench/cost/summary.js --in runs.jsonl` then
  `node bench/cost/table.js --in runs-summary.json --label after`.
