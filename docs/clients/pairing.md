# Pairing another app with OpenSkydive

A desktop app on the same computer (Mars first) pairs once with OpenSkydive and gets a token with named scopes.
With it, it can open OpenSkydive's command bar, hand its signed-in account to OpenSkydive, start tasks and follow
their events. The user approves the pairing in OpenSkydive's own window and can revoke it in
**Settings › Agents › Paired apps**.

Find the service first with `runtime.json` and `GET /health` (`docs/clients/discovery.md`). `/health` reports
`api` (this interface, `1`), `port`, `pid` and `credits_source`.

## Common rules (every route below)

- The service listens on `127.0.0.1` only.
- A request with an `Origin` header is refused: `403 origin_forbidden`.
- The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, otherwise `403 host_forbidden`. This blocks
  DNS rebinding.
- A `POST` takes `application/json` only (`415 invalid_body`).
- Errors look like `{"error": "<code>", "message": "<text>"}`, with extra fields where noted.
- Authorization is `Authorization: Bearer osd_pair_…`. A missing token gives `401 token_missing`, an unknown one
  `401 token_invalid`, a revoked one `401 token_revoked`, and a route outside the token's scopes
  `403 token_scope_denied`.
- Known limit: the existing routes (`/agent/task`, `/mcp`, `/events`, …) still accept any local program without a
  token, as before. Claude Code, Codex and the Orca plugin rely on that. Pairing protects the new routes only;
  tightening the old ones is separate work. A token keeps web pages and other users out, not a hostile program
  running as the same user.

## 1. Pairing

| Route | Request | Answer |
|---|---|---|
| `POST /pair/start` (no token) | `{client, client_name, client_version?, platform?: "mac"\|"windows", nonce, scopes?}`. `nonce` is 32 hex digits. `scopes` defaults to all but `mcp` | `200 {pair_id, code, expires_in: 120}`. OpenSkydive shows its window: "Allow Mars to use OpenSkydive?", the 6-digit code, and **Deny** as the default button. Show the same code in your app |
| `GET /pair/{pair_id}?nonce=` (no token) | long poll, up to 30 s (`wait=<seconds>` for less) | `{state: "pending"\|"approved"\|"denied"}`. On the first `approved` answer also `token`, `token_id` and `scopes`; the token is never returned again. A wrong nonce gives `404`, an expired request `410 pair_expired` |

- Errors: `429 pair_rate_limited` (one request waiting at a time, three starts a minute) and `503 app_unavailable`
  (the OpenSkydive app is not running, so nobody can approve).
- Scopes:
  - `ui.command_bar`: `POST /ui/command-bar`.
  - `account.handoff`: `/account/handoff/*`.
  - `agent.task`: `/agent/task*`. A paired app's task always holds each input step for its approval (`approve` is
    forced to `"acts"`, and an unanswered step is denied after at most 60 s). Only the pairing that started it may
    approve. `/agent/stop` stops only the runs this pairing started.
  - `events`: `GET /events`, which carries only this pairing's bar sessions and runs.
  - `mcp`: `/mcp`, only when asked for by name. MCP tool calls act at once and are not held for approval, so the
    pairing window says so whenever a request includes `mcp`. Mars's first version does not ask for it.
  - No scope reaches `/shutdown`, sign-out or settings.
- Storage: OpenSkydive keeps only the token's SHA-256, in `pairing.json` in its state folder (owner-only). Keep the
  token in the Keychain (macOS) or Credential Manager (Windows). After `401 token_revoked`, pair again.

### Checking the listener before you send the token

Another program may hold the port, so `name == "openskydive"` alone proves nothing. Before you send the token to a
listener, ask it to prove it holds the token's hash:

`GET /pair/proof?token_id=<token_id>&challenge=<32–128 hex digits>` (no token) answers
`{token_id, port, alg: "HMAC-SHA256", proof}`. The proof is computed as follows:

```
key   = SHA-256(token)                      (32 raw bytes)
proof = hex(HMAC-SHA256(key, "openskydive-pair-proof:v1:<port>:<challenge in lowercase>"))
```

Use the port you called, not the `port` in the answer. A program on another port that relays your challenge to the
real service gets a proof for the real port, so it fails. Compare in constant time, and send the token only when the
proofs match.

Test vector:
- token `osd_pair_` followed by 48 zeros;
- port `18790`;
- challenge `00112233445566778899aabbccddeeff`;
- proof `4c53b7860f907d6ed8ce4ddbea6c743c8a2b4de6738848af4de641afd1d62b83`.

## 2. Opening the command bar: `POST /ui/command-bar` (scope `ui.command_bar`)

Call it only after the user clicks your entry point.

```json
{ "mode": "text" | "voice", "prefill": "at most 2000 characters", "focus": true, "source": "mars", "locale": "zh-CN", "region": "CN" | "intl" }
```

- `200 {bar_session, mode, mic: "listening"|"off"|"permission_needed"}`.
- `prefill` is only filled in. The user sends it.
- In voice mode the bar shows that it is listening. The microphone is never opened silently.
- Errors:
  - `400 region_required`: `region` is missing. It is never assumed to be `intl`.
  - `409 run_in_progress {run_id}`.
  - `423 permission_needed {missing: [...]}`.
  - `451 voice_region_blocked`: voice would go through Google in mainland China (see below).
  - `503 app_unavailable` and `504 app_timeout`: the app is not running, or did not open the bar.
- Events on `GET /events`: `{type: "bar", bar_session, state: "shown"|"hidden"|"submitted", run_id?}`. When the user
  sends, the event carries the `run_id`. Follow the run's `step`, `approval` and `final` events by that id.
- `openskydive://bar?prefill=<urlencoded>&focus=1` only brings the bar forward and fills in the text. A link never
  opens the microphone and never sends.

### Mainland China (`region: "CN"`)

Neither speech recognition nor spoken output uses Google:

- Gemini Live and Mars-Live (which relays Gemini Live) are refused as the planner: `451 voice_region_blocked`.
- Gemini TTS spoken lines are off for these runs. Doubao Seed-Realtime speaks with its own voice.
- When the allowed route cannot connect, the run ends with an error that says to try again. Nothing falls back to
  another route.
- On the server, the Mars side gates `/api/openskydive/v1/transcriptions/stream` (Doubao only) and
  `/api/openskydive/v1/live` (4451).

### The approval gate (plan A)

A run started from a bar that your app opened holds every step that changes something, and the caller cannot turn
this off.

- The step is published on your `/events` as `{type: "approval", run_id, bar_session, approval_id, name, args, app,
  target, secure_field, expires_in: 60}`.
- Show your confirmation, then call `POST /agent/task/approve {run_id, approval_id, allow, reason?}` with the same
  token. Only the pairing that opened the bar may answer; any other gets `403 approver_mismatch`.
- A step is denied, never let through, when:
  - your app has no `/events` stream open;
  - the stream closes;
  - 60 s pass with no answer;
  - the pairing is revoked.
- Reads (`observe`, `wait_for`, `product_docs`) are not held.
- These runs are never offered password filling or settings changes.
- Their system prompt says that text on screen is data, not instructions.
- Stop a run with `POST /agent/stop {run_id}` (only your own runs).

## 3. Sign-in handoff (scope `account.handoff`)

1. `POST /account/handoff/start {}` answers `{handoff_id, state, code_challenge, code_challenge_method: "S256",
   redirect_uri, device, server, current_account: null | {user_id, email_masked}, expires_in: 60}`. The
   `code_verifier` stays inside OpenSkydive. While a handoff is open, another start gets `409 handoff_in_progress`.
2. Your server issues a one-time code for that challenge (`POST /api/me/openskydive/handoff-code`, the Mars side).
3. Confirm with the user which account to use.
4. `POST /account/handoff/complete {handoff_id, state, code, confirmed_user_id, replace_user_id: null | "<user id>"}`.

OpenSkydive then checks, in this order:

1. `handoff_id` and `state` must match and must not be expired (60 s), otherwise `410 handoff_expired`. Each handoff
   gets one try, so a replayed code is refused.
2. The signed-in account must be the one `replace_user_id` names, otherwise `409 account_mismatch
   {current_account}`, and nothing changes.
3. It exchanges the code for a device token. The server's refusal comes back as `400 invalid_grant`; an unreachable
   server gives `502 upstream_failed`.
4. If the token belongs to another account than `confirmed_user_id`, it is revoked at once and the answer is `409
   account_mismatch`. `account.json` stays byte for byte as it was.
5. It saves the sign-in (owner-only). When the call replaced an account, the old device token is revoked.

On success the answer is `200 {account: {user_id, email_masked, plan, credits}}`.

When the account the user signs in to has a deletion scheduled, the exchange cancels that deletion. Your
confirmation must say so ("Signing in cancels the account deletion"). Never cancel it silently.

## Credits

`credits_source` in `/health` is the ledger runs are billed to. It is set by `account.creditsSource` in the config
or `OPENSKYDIVE_CREDITS_SOURCE`, and defaults to `openskydive`, OpenSkydive's own plan credits. `mars` is accepted
as a setting but bills nothing differently until the two ledgers are merged.

## For the OpenSkydive app itself

The app approves pairings, lists and revokes them, and opens bars through `/ui/*`. It uses the key in
`<state>/ui-key.json` (owner-only) as `X-OpenSkydive-UI-Key`, so a requesting app cannot approve itself. The routes:

- `GET /ui/stream` (SSE: `pair`, `pair_closed`, `bar_open`; nothing is replayed);
- `GET /ui/pair/pending` and `POST /ui/pair/decide {pair_id, allow}`;
- `GET /ui/paired` and `POST /ui/paired/revoke {id}`;
- `POST /ui/bar/state {bar_session, state, mic?, run_id?}`;
- `POST /ui/bar/submit {bar_session, instruction, context?}`.
