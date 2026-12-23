# Mars-owned command bars (phase one)

Mars only opens OpenSkydive's command bar. Everything after that happens in OpenSkydive's own bar: the task, its
progress and the payment question. A bar opened this way bills the signed-in Mars account. OpenSkydive's own sign-in,
purchases and billing stay the default and keep working without any Mars account. Mars is one more billing source.

This is **off by default**. Turn it on with `account.marsBilling: true` or `OPENSKYDIVE_MARS_BILLING=1`. Accepted Mars
origins are `https://marsdata.ai` and `https://canary.marsdata.ai`. `https://beta.brezza.fun:8023` is accepted only with
`account.marsDevOrigins: true` or `OPENSKYDIVE_MARS_ALLOW_BETA=1`.

## Opening a Mars-owned bar

All three calls use the paired token (`docs/clients/pairing.md`, scope `ui.command_bar`).

1. **Prepare.** `POST /ui/command-bar/prepare {region: "intl", mode: "text"|"voice", origin}` returns
   `{bar_session, code_challenge, code_challenge_method: "S256", expires_at}`.
   - OpenSkydive creates the PKCE verifier and keeps it in memory; the verifier never leaves the service.
   - The prepared session is used once, lasts 60 s and is bound to this pairing.
   - A missing `region` returns `400 region_required`, and anything but `"intl"` returns `451`.
   - An origin that is not accepted returns `403 mars_origin_forbidden`.
2. **Code.** The Mars app gets a code for that challenge from its own server:
   `POST /api/me/openskydive/bar-sessions/code {code_challenge}` returns `{code, expires_at, bar_session_id}`.
   That `bar_session_id` is Mars's own number for the session. OpenSkydive's `bar_<hex>` id is a different thing.
3. **Open.** `POST /ui/command-bar {bar_session, code, mode, region, locale?, prefill?, focus?}`.
   - OpenSkydive redeems the code itself:
     `POST <origin>/api/openskydive/mars/bar-sessions/exchange {code, code_verifier}` returns
     `{bar_session_id, billing_owner, credential, expires_at}`.
   - Only after that does the bar open. In voice mode it then listens.
   - If redemption fails, the bar does not open (not even as a standalone bar), the microphone stays off, and Mars gets
     the error (`401 invalid_launch_code`). The prepared session is used up either way: prepare again for a new code.
   - The answer adds `billing_owner: "mars"`.

The bar credential lives in memory only and lasts 12 hours at most, whatever Mars answers. It cannot call models.

## Tasks in the bar

Each send from the bar starts one Mars task. These calls are made with the bar credential (paths as in Mars_CRM/docs/mars-skydive-billing-contract.md):

| Step | Call |
|---|---|
| New task (at the run's first model call) | `POST …/bar-sessions/tasks {client_task_id}` returns a task grant `{task_id, segment, credential, expires_at}` |
| Next segment after a 100-credit pause (the user sends again, e.g. "continue") | `POST /api/openskydive/mars/tasks/{task_id}/segments {request_id}` |
| Credential about to expire | `POST /api/openskydive/mars/tasks/{task_id}/credential` returns a fresh task credential for the same segment |
| What the bar shows after each run | `GET /api/openskydive/mars/tasks/{task_id}/usage` |

Model calls use the task credential:

- They go to `<origin>/api/openskydive/mars/v1/chat/completions` with `Authorization: Bearer` and
  `X-Mars-Skydive-Call-Id`. The call id stays the same when a call is retried; each new call gets a new id.
- 401, 402, 403 and 409 stop the run at once. There is no retry, no fallback and no OpenSkydive account.
- Redirects are refused.
- A request carries text, tools and up to eight inline PNG or JPEG pictures, each at most 1 MiB and 2048 px per side, in a body of at most 8 MiB. External image URLs, audio, video and pictures past these limits are taken out, with a note to the planner (`src/mars/media.js`).
- When the run ends, one outcome per task and segment is sent to `POST <origin>/api/openskydive/mars/tasks/{task_id}/outcome`.

### Billing indicator

After the bar opens, and after every run, the app receives `{type: "bar_billing", bar_session, billing_owner: "mars",
balance_state, account_credits, daily_credits, available_credits, segment_reserved_credits,
segment_remaining_credits, charged_credits}` on `/ui/stream`. The Mars app receives the same on its `/events`.

- Amounts are in credits: 1 credit is 1000 millicredits.
- When `balance_state` is `daily_only`, the daily balance is shown but never counted in `available_credits`.

## While a Mars task runs

These paths are off, because they would charge the OpenSkydive account:

- hosted vision grounding;
- the voice intent check and its rewrite;
- early app opening;
- Mars Voice cloud dictation (`/voice/*?model=mars`);
- the realtime `/agent/audio` socket;
- OpenSkydive's own receipt and refund calls.

On-device speech recognition stays available.

Confirmation: Mars approves nothing. The bar follows the same rules as a standalone bar, so OpenSkydive asks before a
payment, through the shared confirmation in the bar.

## When the session ends

The session ends in these cases:

- the user closes the bar;
- Mars's account signs out (`POST /ui/command-bar/end {bar_session?}`);
- the pairing is removed;
- 12 hours have passed;
- Mars answers 401 to any call, which is treated as a revocation.

Each time, OpenSkydive does the following, even when Mars cannot be reached:

1. It stops the session's running task.
2. It sends `DELETE …/bar-sessions/current` with the bar credential.
3. It forgets both credentials.
4. It tells the app to close the bar (`bar_close`) and tells Mars (`{type: "bar", state: "ended", reason}`).

A new task in an ended session returns `410`, and nothing falls back to the OpenSkydive account.

The Mars app quitting ends nothing: the open bar stays Mars-owned, new tasks in it included, until it closes.
