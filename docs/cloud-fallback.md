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
  `agent.provider`) and remembers the model it replaced (`agent.beforeLive`); Off returns to it.

Both go through `POST /agent/decider` (`src/agent/decider.js`), so typed switches ("切到 gemini") and agents use
the same path. `GET /agent/decider` reports `realtime`, `live_provider` and each provider's `source`
(`cloud`, `local`, `key`, `live`).

## Cloud fallback

When the planner the user picked fails during a task, the run continues on the hosted default model, on the same
thread, with the steps already done (`src/agent/fallback.js`). The reason is a code:

| reason | When |
|---|---|
| `quota` | HTTP 402, or an answer that says the quota or balance is used up (`insufficient_quota`, "exceeded your current quota", 余额不足) |
| `key` | HTTP 401 or 403, or a missing or invalid key (a refused Doubao handshake is probed once over HTTPS for its status) |
| `busy` | HTTP 429 after the retries |
| `network` | no answer: refused, reset, DNS, timeout |
| `error` | anything else: 5xx, 404, a live session that closed, a bad request |

A used-up quota is not retried while a cloud model can take over. A stop or a steer is not a failure. A hosted
planner never falls back.

The `final` event carries `fallback`:

- `{reason, from, to}` when the cloud model took over; the app shows, before the answer, one sentence such as
  "gemini-3-flash is out of quota or balance, so the cloud model Mars-2.0 Flare took over this task."
- `{reason, from, gap}` with `code: "model_failed"` when no cloud model can: `gap` is `signed_out` or `no_plan`,
  and the app names the next step (sign in, or choose a plan, under Settings > Account).

## Billing and what the command bar says

Founder 2026-12-21: a task that recovered never reads as failed, and a failed or recovered call is never shown as
charged. Status lines while a run recovers are `retrying` (with the wait) and `switching` (with the model it moves
to); no "failed" or "error" word.

A hosted call that fails is not billed: the server bills a call only when the upstream answered it. A stream the
upstream broke off or ended with an error, and a stream the client left before the answer ended (a stop, a steer, the
client's 120 s timeout), are free. The calls the cloud model makes after a fallback are billed as usual.

The numbers come from the server (`src/agent/receipts.js`): every hosted call carries an id (`?osd_call=`, also the `x-openskydive-call` header),
the server keeps a receipt per id (outcome and credits), and a run that had trouble (a fallback, a retried call, or
no answer) reads them with `GET /api/openskydive/me?calls=<ids>`. Its `final` event then carries
`billing: {calls, failed, failed_credits, charged}`, and the apps say, for example, "No credits were charged for the
2 call(s) that failed. The cloud model used 0.8 credits for this task." A failure on the user's own key, a relay or
a local model made no hosted call: the apps say no OpenSkydive credits were charged for it. Signed out, `billing` is
all zeros; when the server keeps no receipts, there is no `billing` and the apps say nothing about credits.
