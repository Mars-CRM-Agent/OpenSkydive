# Mars-billed command-bar tasks (first version)

A task started from Mars can be billed to the signed-in Mars account instead of OpenSkydive's. This is one more
billing source. It does not replace the default: OpenSkydive's own sign-in, purchases and billing keep working
without any Mars account, and standalone tasks do not change. The feature is **off by default**. Turn it on with
`account.marsBilling: true` in the config or with `OPENSKYDIVE_MARS_BILLING=1`.

## Envelope

A paired app (`docs/clients/pairing.md`) adds `mars_task` to `POST /ui/command-bar`:

```json
{ "mode": "text", "region": "intl", "prefill": "…",
  "mars_task": { "task_id": "<server id>", "segment": 1, "base_url": "https://marsdata.ai/api/openskydive/mars/v1",
                 "credential": "<opaque task credential>", "expires_at": "<RFC 3339 UTC>" } }
```

| Check | Answer |
|---|---|
| The feature is off | `403 mars_billing_disabled` |
| `region` is not `"intl"`: `CN`, or missing (missing gets `400 region_required` first) | `451 mars_region_blocked` |
| `mode` is not `"text"` | `400 mars_task_invalid` |
| `base_url` is not `https`, carries user info, a query or a fragment, or its path is not `/api/openskydive/mars/v1` | `400 mars_task_invalid` |
| `base_url` origin is not accepted, including a wrong port | `403 mars_origin_forbidden` |
| `expires_at` is past | `400 mars_task_invalid` |

Accepted origins are fixed: `https://marsdata.ai` and `https://canary.marsdata.ai`. `https://beta.brezza.fun:8023` is
accepted only with a development setting: `account.marsDevOrigins: true` or `OPENSKYDIVE_MARS_ALLOW_BETA=1`.

The endpoint and the credential belong to that one bar session and live only in memory. They are never written to
the config, `account.json`, logs, traces, run records or events, and never reach the app. The credential sits in a
private field that `JSON.stringify` and `util.inspect` do not show.

## Model calls

- `POST <base_url>/chat/completions` with `Authorization: Bearer <credential>` and `X-Mars-Skydive-Call-Id`.
  - There is one id per logical model call. A retry of that call keeps the id; the next call gets a new one.
  - Only 429, 502, 503 and 529 and a request that got no answer are retried, up to two times.
- **401, 402, 403 and 409 stop the task at once.** These cover `invalid_task_credential`, `credits_exhausted`,
  `segment_paused`, `call_in_progress` and `call_already_settled`.
  - The task is not retried, does not fall back, and is never moved to OpenSkydive's own account or another model.
  - The run ends with the error, and the outcome reports `error`.
- **Redirects are refused.** The credential is never sent to the place a redirect names.
- **No new call starts when `expires_at` is too close.** Each call needs its full timeout plus 5 s left.
  - The task then stops and says so. Waiting for approvals counts toward that time.
  - The credential is not renewed in this version.
- **Text and function tools only.** Every image, audio or video part is taken out of each request and replaced with
  a note telling the planner that this step cannot use a picture.
  - Planning uses the accessibility text (AX on macOS, UIA on Windows) and the local vision model for grounding.
  - When a step needs to see the screen, the planner tells the user that this step cannot be done now. Nothing is
    sent through OpenSkydive's account instead.

## Paths that are off during a Mars task

While a Mars bar session is open or its run is going, these paths are off (`src/mars/guards.js`):

- hosted vision grounding (OpenSkydive's account);
- the voice intent check and its rewrite;
- early app opening;
- voice: `/voice/*` routes and the `/voice` and `/agent/audio` sockets answer 409 `mars_task_voice_off`;
- realtime planners: a Mars task always plans on its own endpoint;
- OpenSkydive's receipt and refund calls (`runBilling`): the task makes no OpenSkydive receipt calls, so nothing is
  asked.

## Outcome

When the run ends, the service sends one report per task and segment:
`POST <origin>/api/openskydive/mars/tasks/{task_id}/outcome`, with the same bearer credential and redirects refused.

```json
{ "task_id": "…", "segment": 1, "run_id": "…", "state": "done" | "not_done" | "stopped" | "error",
  "turns": 3, "tool_calls": 5, "ms": 41000, "call_ids": ["…"], "reason_code": "…" }
```

`not_done` means the run ended normally but did not achieve the task. The report carries no amounts: Mars settles
refunds from its own settled calls.
