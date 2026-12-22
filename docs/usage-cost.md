# How long does ¥10 / US$1 last? (draft)

> **Draft, not published.** Copy for the pricing page, README and FAQ waits for the founder's confirmation.
> Measured 2026-12-20/22 with `bench/cost` (method at the end). Figures are about ±20 %: they depend on the task,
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
| Mars-1.8 Ember | 35–55 min | 25–35 min | ~4 credits | 8/10 |
| Mars-2.0 Flare | 10–14 min | 6–10 min | ~15 credits | 9/9 |
| Mars-2.0 Blaze | 7–10 min | 4.5–6.5 min | ~31 credits | 9/9 |
| Mars-Live (live video) | ~3 min | ~2 min | ~5 credits | not re-measured |

## Your own API key (you pay the provider directly)

| Provider and model | ¥10 lasts about | US$1 lasts about | One everyday task | Tasks done (our test) |
|---|---|---|---|---|
| DeepSeek V4.1 Flash (`deepseek-flash`) | 80–120 min | 55–80 min | ~¥0.13 | 7/9 |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | 45–65 min | 30–45 min | ~¥0.21 | 14/20 |
| Doubao Seed 2.1 Lite (`doubao-seed-2-1-lite-260915`)* | 75–115 min | 50–75 min | ~¥0.04 | 9/9 |
| Doubao Seed 2.2 Turbo (`doubao-seed-2-2-turbo-261215`)* | 45–70 min | 30–45 min | ~¥0.10 | 8/9 |
| Doubao Seed 2.1 Pro (`doubao-seed-2-1-pro-260915`)* | 28–42 min | 19–28 min | ~¥0.06 | 9/9 |

\* Doubao rows: measured 2026-12-22 on a test Mac with OpenSkydive 0.1.39, which finishes these tasks in fewer
steps than the 0.1.31 build behind the other rows (Doubao 2.1 Pro there: ~¥0.82 per task).

DeepSeek charges half outside its peak hours (UTC 01:00–04:00 and 06:00–10:00 on weekdays), so its figures
double then. A model that finished fewer than 70 % of the test tasks gets no time figure: a cheap run that does
not finish the task is not cheap.

---

# ¥10 / US$1 大约能用多久？（草稿）

> **草稿，未发布。** 定价页、README 和常见问题的文案等创始人确认后再上线。
> 2026-12-20/22 用 `bench/cost` 实测（方法见文末）。数字约 ±20%，取决于任务本身、需要几步和应用窗口大小。

"活跃分钟"指智能体正在执行任务（思考、点击、输入）的分钟数。打开 OpenSkydive 但不使用不花钱。

## 免费方式

- **通过 MCP 接入你自己的智能体**（Claude Code、Codex 或任何 MCP 客户端）：所有套餐都免费，不消耗积分。
- **本地模型**（Ollama、LM Studio、自己的服务器）：免费。

## Mars 托管模型（套餐积分）

套餐每月赠送积分，用完可以充值。下表按 Starter 套餐价格（¥12.9 / US$1.9）折算。

| 模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| Mars-1.8 Ember | 35–55 分钟 | 25–35 分钟 | 约 4 积分 | 8/10 |
| Mars-2.0 Flare | 10–14 分钟 | 6–10 分钟 | 约 15 积分 | 9/9 |
| Mars-2.0 Blaze | 7–10 分钟 | 4.5–6.5 分钟 | 约 31 积分 | 9/9 |
| Mars-Live（实时视频） | 约 3 分钟 | 约 2 分钟 | 约 5 积分 | 未重测 |

## 自带 API Key（费用直接付给模型服务商）

| 服务商和模型 | ¥10 约可用 | US$1 约可用 | 一个日常任务 | 完成任务（我们的测试） |
|---|---|---|---|---|
| DeepSeek V4.1 Flash（`deepseek-flash`） | 80–120 分钟 | 55–80 分钟 | 约 ¥0.13 | 7/9 |
| Gemini 3.5 Flash-Lite（`gemini-3.5-flash-lite`） | 45–65 分钟 | 30–45 分钟 | 约 ¥0.21 | 14/20 |
| 豆包 Seed 2.1 Lite（`doubao-seed-2-1-lite-260915`）* | 75–115 分钟 | 50–75 分钟 | 约 ¥0.04 | 9/9 |
| 豆包 Seed 2.2 Turbo（`doubao-seed-2-2-turbo-261215`）* | 45–70 分钟 | 30–45 分钟 | 约 ¥0.10 | 8/9 |
| 豆包 Seed 2.1 Pro（`doubao-seed-2-1-pro-260915`）* | 28–42 分钟 | 19–28 分钟 | 约 ¥0.06 | 9/9 |

\* 豆包三行：2026-12-22 在测试机上用 OpenSkydive 0.1.39 实测，这一版完成同样任务的步数比其他行使用的 0.1.31 少（豆包 2.1 Pro 在 0.1.31 上每个任务约 ¥0.82）。

DeepSeek 非高峰时段（工作日 UTC 01:00–04:00 和 06:00–10:00 以外）半价，此时可用时间翻倍。完成率低于 70% 的模型不给时长：便宜但完不成任务，并不便宜。

---

## Method

- Five everyday tasks from `bench/compare-video/scenarios/` (Calculator, a reminder, renaming five files, 2048,
  an HTML page in TextEdit), each run 2–4 times per model, model order rotated, apps quit between runs.
  A task counts as done only when the app's own state shows it (`readback`), never on the model's word.
- Tokens come from each model's streamed usage report (`stream_options.include_usage`), per run.
- Prices are the providers' official list prices read on 2026-12-20 (`bench/cost/prices.js`, sources there);
  USD/CNY 6.70. Hosted credits follow production billing since 2026-12-21: list price × 3, cached input at
  the cached rate (`OPENSKYDIVE_CACHE_BILLING`), and the Starter plan's 300 credits (190 before 2026-12-20).
- Rebuild the table: `node bench/cost/summary.js --in runs.jsonl` then
  `node bench/cost/table.js --in runs-summary.json --label after`.
