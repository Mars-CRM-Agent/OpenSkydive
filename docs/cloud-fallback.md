# Switching models in the command bar, and the cloud fallback

Issue #43. The Agent menu in the command bar switches the planner at once, without Settings or a restart, and a
task whose picked model fails goes on with the hosted model.

## Switching

The Agent menu lists:

- **Built-in planner model**: every model that plans turn by turn, with where it runs: Cloud (the hosted models of
  a plan, such as Mars-2.0 Flare), Your API key (an official API or a relay, [relay providers](relay-providers.md))
  or Local. A model picked here wins over the hosted default of a signed-in account (`agent.plannerPinned` in
  config.json); picking a hosted model clears that.
- **Live video**: Off, or a live video service: Mars-Live (while the plan includes it), Gemini Live and Doubao
  Seed-Realtime 1.0 (always listed; one not set up yet gets its provider entry when picked, as Settings > Model >
  Live video adds it, and its key comes from that page). On writes the same keys that page writes (`agent.realtime`,
  `agent.provider`) and remembers the model it replaced (`agent.beforeLive`); Off returns to it. A
  live service plans only: it never reads screenshots, so `loadConfig` skips its entry when it picks the vision
  provider and uses the built-in preset when no other entry has a `baseUrl`.

Both go through `POST /agent/decider` (`src/agent/decider.js`), so typed switches ("切到 gemini") and agents use
the same path. `GET /agent/decider` reports `realtime`, `live_provider` and each provider's `source`
(`cloud`, `local`, `key`, `live`).

## When the picked model fails

Founder 2026-12-21: "出错期间不扣分，主要是告诉用户错误是什么就可以了；确保能告知用户准确原因的情况下，不需要转云端。"
When the planner fails during a task, the failure gets a reason code (`src/agent/failure.js`; the HTTP status
decides first, the words only where the status cannot):

| reason | When | Next step the apps name |
|---|---|---|
| `quota` | HTTP 402, or a 400/403/429 that says the quota or balance is used up (`insufficient_quota`, "exceeded your current quota", 余额不足) | top up with the provider, or pick another model |
| `credits` | a hosted 402 `credits_exhausted` | a bigger plan, or the user's own model |
| `plan` | a hosted 402 `plan_required` | choose a plan, or the user's own model |
| `key` | HTTP 401 or 403, or a missing or invalid key (a refused Doubao handshake is probed once over HTTPS for its status) | paste a valid key (hosted: sign in again) |
| `model` | HTTP 404, or "model not found" | check the model name |
| `busy` | HTTP 429 after the retries | wait a minute, or pick another model |
| `timeout` | no answer in time | check the service, or pick another model |
| `local` | a loopback model server refused the connection: it is not running | start it (Ollama, LM Studio) |
| `network` | no connection: DNS, refused, reset, a websocket that did not open | check the network and the address |
| `error` | anything else: 5xx, a live session that closed | try again, or pick another model |

A cause that can be named (every reason but `error`) ends the run with `code: "model_failed"` and the `final`
event's `fallback: {reason, from, hosted?}`; the app says what went wrong, the next step, and that the failed call
cost no OpenSkydive credits. No cloud model takes over. A used-up quota is not retried, so the user hears it at once.

Only `error` (a cause that cannot be named) hands the task to the hosted default model, on the same thread with the
steps already done (`src/agent/fallback.js`), and only when the user's own, relay, local or live-video planner
failed and "Use the hosted model" is on. Picking one of one's own models turns that setting off (issue #48), so in
practice this covers a live-video service whose session broke off. The `final` event then carries
`fallback: {reason: "error", from, to}`. With hosted off, signed out or without a plan, the run ends with the reason
as above. A hosted planner never falls back; it ends with its reason and `hosted: true`. A stop or a steer is not a
failure.

## Billing and what the command bar says

Founder 2026-12-21: a task that recovered never reads as failed, and a failed or recovered call is never shown as
charged. Status lines while a run recovers are `retrying` (with the wait) and `switching` (with the model it moves
to); no "failed" or "error" word.

A hosted call that fails is not billed: the server bills a call only when the upstream answered it. A stream the
upstream broke off or ended with an error, and a stream the client left before the answer ended (a stop, a steer, the
client's 120 s timeout), are free. The calls the cloud model makes after a fallback carry `osd_fallback=1` and are not
billed either (receipt outcome `waived`), up to a per-account daily cap on the server
(`OPENSKYDIVE_FALLBACK_WAIVE_DAILY`, default 20 credits; the mark is the client's word, so the cap bounds it); past
the cap they are billed and show as such.

The numbers come from the server (`src/agent/receipts.js`): every hosted call carries an id (`?osd_call=`, also the `x-openskydive-call` header),
the server keeps a receipt per id (outcome and credits), and a run that had trouble (a fallback, a retried call, or
no answer) reads them with `GET /api/openskydive/me?calls=<ids>`. Its `final` event then carries
`billing: {calls, failed, failed_credits, waived, charged}`, and the apps say, for example, "No credits were charged for the
2 call(s) that failed. The cloud model used 0.8 credits for this task." A failure on the user's own key, a relay or
a local model made no hosted call: the apps say no OpenSkydive credits were charged for it. Signed out, `billing` is
all zeros; when the server keeps no receipts, there is no `billing` and the apps say nothing about credits.

### An unfinished task is refunded

Founder 2026-12-21: a task that does not finish costs nothing. Every hosted call also names its task
(`?osd_task=<run id>`), and the server binds the call to that task. When a run ends unfinished (the model said it could
not finish, the completion check failed, or an error ended it; a stop the user asked for, and a run paused at its step
budget that "continue" resumes, are not refunded), the service
sends `POST /api/openskydive/refund {task, calls}` once its receipts are in (`src/agent/refund.js`). The server gives
back what those calls cost: only this task's calls, each call once, each task once. `billing` then carries `refunded`
(the server's number) and `charged` minus it, and the card reads "This task could not be finished, and 9.07 credits
were refunded." with the details on the next line. When the server refuses (`refund: "cap"`, a daily refund limit) or
does not answer (`refund: "unavailable"`), the run stays billed and the card says so and what it cost.
