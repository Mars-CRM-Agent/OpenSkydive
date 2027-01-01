# Account, plans and cloud features

Signing in is optional. Every local feature (the executor, local models, MCP) works without an account.
An account adds three things: hosted model tokens from a paid plan, log upload for remote troubleshooting,
and long-term memory kept across machines and reinstalls. A signed-in device also keeps a usage log (which kind of action ran on
which app, and whether it worked; never text, screen contents or files), described in [usage-log.md](usage-log.md).


Accounts are MarsDataAI accounts: the same sign-in (email code, phone, Google, Apple, WeChat) as
<https://marsdata.ai>. The app never sees a password and never holds a MarsDataAI session. It holds only an
OpenSkydive device token that can do the calls below and nothing else, and that the user can revoke.

## Sign-in

1. The app asks the local service for a sign-in URL (`POST /account/login`).
2. The service makes a random `state` and a PKCE verifier, keeps both for 24 hours in `<state dir>/sign-in.json`, mode
   0600 (`src/account/links.js`), and answers
   `https://marsdata.ai/openskydive/connect?state=<state>&code_challenge=<S256>&redirect_uri=http://127.0.0.1:<port>/account/callback&device=<host name>&expires_in=86400`.
   A first sign-up can take longer than a few minutes and the service can restart meanwhile, so a link survives both.
   Each link works once; the 20 newest are kept. `expires_in` tells the page how long the link lives, in seconds; the
   page takes a link without it (v0.1.52 and earlier) as living 10 minutes.
3. The app opens that URL in the default browser. The page signs the user in with the website's normal
   sign-in if needed, shows "Connect OpenSkydive on <device>?" and, on approval, redirects the browser to
   `redirect_uri?code=<one-time code>&state=<state>`. The code lives 5 minutes and works once. Cancel sends
   `redirect_uri?error=access_denied&state=<state>`, which the callback page reports.
4. The service checks `state`, then exchanges the code (below) and stores the device token in
   `<state dir>/account.json`, mode 0600. The browser tab shows "You can close this tab".

`redirect_uri` must be `http://127.0.0.1:<port>/account/callback` (loopback only, any port).

### Proxy

The browser reaches the website by its own route, often a system proxy (a VPN in proxy mode, a company proxy).
The service's own calls (the code exchange, the hosted models, the usage log) follow the same proxy
(`src/net/proxy.js`): `OPENSKYDIVE_PROXY` (`off`, or an `http://host:port` URL) first, then `HTTPS_PROXY` /
`HTTP_PROXY` / `ALL_PROXY`, then the system setting (Windows Internet Settings, macOS `scutil --proxy`), with its
bypass list. Loopback never goes through it. A proxy auto-config (PAC) script and SOCKS-only proxies are not
followed; the service log says so on start (`proxy: …`). Needs Node 24.5 or later (the apps bundle it).
The route is read at start and again after any account call that did not reach the server (`rerouteProxy`,
`AccountApi.reroute`): a user who turns a VPN or proxy off while the service runs would otherwise leave every call
going to a proxy that is gone (`unreachable_econnrefused`), and one who turns it on, every call timing out. The
read replaces the earlier route through the function Node's `setGlobalProxyFromEnv` returns, so the next try (the
code exchange retries after 1 s and 4 s) takes the browser's route; a change logs `proxy: … (read again: …)`.
When the read names the same proxy that just failed, the next try goes direct (`goDirect`, log `proxy: … is still
set but a call through it did not reach the server; direct`): a system proxy the browser gets through can still fail
every call of the service (a TLS-inspecting proxy whose certificate only the system store trusts, or a PAC script that
sends the browser direct while the plain proxy setting points elsewhere). A direct call that fails in turn reads the
setting again and takes the proxy back, so the exchange's three tries alternate between the two routes.

### When a sign-in does not finish

The website only learns that the user approved Connect; the rest happens on the user's machine. The service logs
each way it can stop, one line each, without the code, verifier, state or e-mail (`src/account/signin.js`):

| Service log | Meaning | `sign_in` event `error_code` |
|---|---|---|
| `sign-in link opened N s ago never came back` | a newer link opened 20 s or more later: the browser never reached `127.0.0.1:<port>` | `timeout` |
| `sign-in link still open after N min` | the browser has not come back after 10 minutes; the link still works, and the service reports it to the server (below) | `timeout` |
| `sign-in link expired after N min` | a link nobody came back to was dropped after 24 hours | `timeout` |
| `sign-in failed at link: bad_state` | the link is unknown (used already, or opened by another computer or another OpenSkydive; the log gives the uptime) or older than 24 hours | `not_found` |
| `sign-in failed at website` | the user cancelled, or the website sent no code | `aborted` |
| `sign-in failed at network: unreachable … (3 tries)` | the browser came back but the service could not reach the server in three tries (see Proxy and below); the page tells the user | `other` |
| `sign-in failed at exchange` | the server refused the code | `invalid_args` |

The code exchange (`POST /api/openskydive/device/token`) is the one call a sign-in cannot repeat later, so the service
tries it up to three times, 1 s and then 4 s apart, while the server was not reached at all (no connection, a reset,
a timeout: `AccountApi.callReaching`); each retry logs `code exchange try N did not reach the server`. A proxy or
VPN that drops one connection no longer ends the sign-in. A refusal from the server is never sent again. The three
tries end within 50 s, before the browser gives up on the callback page and well inside the code's 5 minutes.

Each also queues a `sign_in` usage event with `ok` false (docs/usage-log.md); signed out it is held and sent
with the sign-in that finally works, so attempts before a success are counted.

A failed callback page also reports to the server from the browser, which often reaches it when the service cannot
(a proxy only the browser uses): `navigator.sendBeacon` posts `{stage, error, version, os, code?, challenge?}` to
`POST /api/openskydive/signin/report` as `text/plain` JSON, a CORS simple request (`reportBeacon`). `code` is the
one-time code from the callback URL, which the server issued to this browser and burns on receipt; `challenge` is
the link's PKCE challenge, sent when the service still knew the link. A finished sign-in sends nothing. A network
failure's `error` is `unreachable_<code>` when the last try had a transport code (`reportedCode`: lower case, at most
40 characters, such as `unreachable_econnreset`, `unreachable_timeouterror` or `unreachable_self_signed_cert_in_chain`
from a TLS-inspecting proxy), plain `unreachable` otherwise: the server never sees a call that did not reach it, so
this code is its only evidence of why.

A link whose browser never came back has no callback page to report it, so the service reports it itself 10 minutes
after it opened (`SignInLog.watch`): `POST /api/openskydive/signin/report` with
`{challenge, stage: "link", error: "no_return", version, os}`. The link keeps working
afterwards. The server then knows the browser never reached
`127.0.0.1:<port>` (a blocked or closed tab, or a security tool on the loopback), as distinct from a service that
never reached the server (no install row) or a callback page that failed.

That timer ends with the service. When the service starts it takes over the links an earlier run opened on the same
port and never reported (`SignInLog.resume`): one report each, at the same 10 minutes after the link opened and at
least 20 s after the start. `version` then carries how the earlier run ended as build metadata, such as
`0.1.75+restart.quit`. The words are `quit`, `update` (it quit to install an update), `update-failed` (that update
did not install, `updates/failed.json`), `crashed`, `exited`, `killed`, `service` (the app kept running and only
its service started again) and `unknown`, read from the Windows app's `crash.log` (`last-run.js`); macOS keeps no such
record and sends `unknown`. No line of that file is sent.

## Server API

Base URL `https://marsdata.ai` (override with `OPENSKYDIVE_ACCOUNT_API` or the config's `account.api`).
Every call after the exchange sends `Authorization: Bearer <device token>`. Errors are
`{ "error": "<code>", "message": "<text>" }` with a 4xx or 5xx status. Codes: `invalid_grant` (a bad, expired or
used code, or a PKCE mismatch), `invalid_redirect_uri`, `unauthorized` (missing or revoked token), `invalid_body`,
`payload_too_large`, `unknown_plan`, `not_found`; the model proxy answers 402 `plan_required` or `credits_exhausted`, and for an install token 402 `sign_in_required`.

| Call | Body | Answer |
|---|---|---|
| `POST /api/openskydive/device/token` | `{code, code_verifier, redirect_uri}` | `{token, account}` |
| `DELETE /api/openskydive/device/token` | none | `{ok: true}`; revokes this device token |
| `GET /api/openskydive/me` | none | `{account}` |
| `POST /api/openskydive/signin/report` | `{stage, error, version, os, code?, challenge?}` as `text/plain` JSON (no token) | 204; the callback page's failure report, above |
| `POST /api/openskydive/install/token` | `{device}` (no token) | `{token, install}`; an `osa_…` install token, below; 429 `too_many_installs` past 3 new installs per address a day |
| `GET /api/openskydive/install/me` | none (Bearer `osa_…`) | `{install}` |
| `GET /api/openskydive/plans` | none (no token needed) | `{plans: [plan]}` |
| `POST /api/openskydive/checkout` | `{plan, currency}` (`usd` or `cny`, either case) | `{url, order_no}`; Stripe Checkout, with Alipay for `cny` |
| `GET /api/openskydive/orders/:order_no` | none | `{order: {order_no, plan, currency, amount, status, created_at, paid_at, expires_at, checkout_url}, account}`; settles a pending order Stripe reports paid first; 404 for another account's order |
| `POST /api/openskydive/logs` | `{reason, client, files: [{name, text}]}` (at most 4 MB) | `{id}`; a ticket support can read |
| `POST /api/openskydive/usage` | `{device, records}` (at most 200 records, 256 KB) | `{accepted, duplicates}`; see [usage-log.md](usage-log.md) |
| `GET /api/openskydive/memory` | none | `{notes: [{id, text, created_at}]}` |
| `POST /api/openskydive/memory` | `{notes: [{text}]}` (at most 50 per call) | `{ids}` |
| `DELETE /api/openskydive/memory/:id` | none | `{ok: true}` |
| `GET /api/openskydive/skills` | none | `{skills: [skill]}`; enabled skills only, newest updated first |
| `GET /api/openskydive/support/identity` | none | `{app_id, user_id, token}`; signed Intercom identity |
| `DELETE /api/openskydive/data` | none (device token only) | `{ok: true, deleted: {memory, skills, logs, activity, notices, usage, connect_codes, signup_source, devices}}`; deletes the OpenSkydive data now (Deleting your data or your account below) |
| `POST /api/openskydive/account/deletion/code` | `{}` | `{channel, target, expires_in_seconds}`, `channel` `email` or `phone` (target masked, e.g. `b****@example.com`), or `{channel: "none"}` when the account has no confirmed email or phone |
| `POST /api/openskydive/account/deletion` | `{code}` (no code for channel `none`) | 202 `{deletion: {status: "scheduled", purge_after}}`, 200 with the same body for a request already open; 400 `verification_required`, or the code's refusal (`otp_expired`, …) |
| `GET /api/openskydive/notices` | none | `{notices: [notice]}`; unseen, unexpired, oldest first, at most 5 (Notices below) |
| `POST /api/openskydive/notices/:id/seen` | `{}` | `{ok: true}`; idempotent; 404 for another account's notice |
| `POST /api/openskydive/v1/chat/completions` | OpenAI Chat Completions, streaming | OpenAI-compatible; metered against the plan |
| `GET /api/openskydive/v1/transcriptions/stream` | WebSocket, query `locale`, `phrases` | Mars Voice, below; metered against the plan |

`account` is `{user_id, email, plan, plan_ends_at, plan_cancelled_at, credits: {used, limit}, gateway, voice, live}`; `voice` is
`{path, model}` while a plan runs and the server has Mars Voice (below), `null` otherwise, and `live` likewise for
Mars-Live (below). `plan` is `trial` during the
free trial (below), a plan id while a paid plan runs, and `null` otherwise. `gateway` is `null` until a plan is active, then
`{base_url, model, convention, context_tokens, models}`. `models` lists every hosted model as
`{id, convention, reasoning_style, default_reasoning, context_tokens}`, default first: `Mars-1.8 Ember`,
`Mars-2.0 Flare` and `Mars-2.0 Blaze`, each with `reasoning_style` `openai` (`reasoning_effort` low, medium or
high) and `default_reasoning` `low`. `model` and `convention` repeat the default model, for clients that read
only those. The service adds each model as a provider with the device token as its API key: the default as
`openskydive-cloud`, the others as `openskydive-cloud-<last word of the id, lowercased>` (`-flare`, `-blaze`).
A planner with no thinking level picked sends `default_reasoning`. `convention` is how the model writes
coordinates ([models.md](models.md)).

A plan is `{id, name, usd, cny, period, credits, features: [text]}`.

## Default model

The command bar's default planner is the hosted `Mars-2.0 Flare` (founder 2026-12-21, "2a 给 200 限额 要求登录"),
no longer the built-in local preset `local-qwen4`, which a fresh computer does not run. `src/agent/planner-pick.js`
decides, in order: live video on the user's own key; signed in with a plan, the hosted model (as below); signed out, a
hosted model picked in the Agent menu while free credits are left; a model the user set up (a pick in the Agent menu or
Model settings, an active provider other than the shipped preset, `OPENSKYDIVE_PROVIDER`, or the preset while its server
answers); signed out, the hosted default on the free credits (below); else the hosted default by name, so the task asks
for sign-in (code `no_model`). The preset stays the default vision model behind the MCP tools.

### Free credits without signing in

A signed-out install gets 200 free credits on the hosted default (founder 2026-12-21). The service asks once for an
install token (`POST /api/openskydive/install/token`, `src/account/free.js`) and keeps it in `<state dir>/install.json`,
apart from `account.json`, so signing out does not ask again. `install` is `{id, credits: {used, limit}, gateway}`;
its `gateway` lists only the default model, and the server runs every call on the default whatever it names. The
service adds that model as `openskydive-cloud` with the install token as its key, and `GET /account` reports
`free_credits: {used, limit}` while signed out. The server meters these calls with the account pricing but creates no
account and keeps no usage row; it stores only a hash of the caller's address, to cap new installs at 3 per address a day.
Spent, the proxy answers 402 `sign_in_required`: the run ends with code `free_used` ("You have used the free credits…
Sign in to get the free trial: 2,000 credits for 30 days."), both apps show it with Sign in, and the service stops
offering the free model. Signing in grants the account's own trial as before; the 2,000-credit trial is unchanged. The
command bar's credits strip shows the free credits left from the first one spent, with Sign in in place of Top up and
Plans. A user who set up their own model (above) keeps it while free credits are left.

### Unfinished task refunds

When a signed-in task ends unfinished (the model reports it could not finish, the completion check fails, or an error
ends the run), the service asks `POST /api/openskydive/refund {task, calls}` once the run's receipts are in, and the
server returns the credits those calls cost up to the account's daily cap (`src/agent/refund.js`). Tasks stopped by the
user, and runs paused at their step or credit budget that "continue" resumes from, are not refunded.

Signed-out free credits are never refunded: the service sends no refund request without a device token, and the server
rejects `osa_…` install tokens on `POST /api/openskydive/refund` with 401 `unauthorized`. When a signed-out task that
used free credits ends under those same failure conditions (not stopped by the user, not paused, not `free_used`),
`runBilling` (`src/agent/receipts.js`) marks `billing.refund: "sign_in"`: both macOS and Windows apps keep the failure
details, tell the user that signing in refunds unfinished tasks and grants new accounts a 30-day 2,000-credit free
trial, and show the Sign in button on the output card. Signed-in runs, user stops, paused runs, own-model runs, and
external MCP calls never show this prompt.

## No model setup

Signing in is the whole model setup (founder 2026-12-18): from the first task after sign-in the command bar plans on
the hosted default, `Mars-1.8 Ember` (`openskydive-cloud`), with no provider, API key or model pick first. What makes
it so, in order:

1. The server grants the free trial on the sign-in exchange (Free trial below), so the sign-in answer already carries
   a `gateway`, and the service adds the hosted models as providers before the browser tab closes
   (`src/account/index.js` `callback`, `applyProvider`). The service re-reads the account at every start.
2. While signed in with a gateway and "Use the hosted model for the agent" on (`use_hosted`, on by default and reset
   by signing out), the hosted default is the planner whatever the Model settings hold: a saved local pick
   (`agent.provider`) does not override it, only a hosted model the user picked in the Agent menu does
   (`hostedProvider`, `src/agent/runs.js` `plannerName`). Turning the switch on, or signing in again, releases
   an own model pinned in the Agent menu (`agent.plannerPinned`). In decider `auto` the task stays on this planner unless
   an MCP agent is attached; a hosted planner is never probed as a missing local server (`src/agent/reach.js`).
3. Clicks found by vision (`locate_click`, vision waits) use the configured vision model, by default a local
   one that a fresh computer does not have. When its server does not answer, they run on the hosted default instead
   (`src/vision/index.js` `fallback`, wired in `src/http.js`; only while the vision model is a local one, and only
   while the hosted model serves the planner).
4. Signed in without a running trial or plan (the trial ended, nothing bought), there is no hosted model: with no
   other usable model a task ends with code `no_plan` ("Your account has no active plan…"), which both apps show in
   their language with the "Open Settings > Account" button, never pointing to MCP agents (`src/agent/delegate.js`).

Onboarding asks for no model on either platform. Signed out, the local and open-model path is unchanged: a task
with no usable model ends with code `no_model`, telling the user to sign in or add a model.

The website needs two more things from the server: `GET <base>/openskydive/checkout?plan=<id>&currency=usd|cny`, a page
that signs the buyer in and redirects to Stripe Checkout (the pricing page links there), and CORS on
`GET /api/openskydive/plans` for `https://openskydive.bot`.

## Web console

A signed-in page on the website where the account holder manages what the app's Settings > Account shows, plus
API keys. It is served at `https://openskydive.bot/console/<page>` by the MarsDataAI web app (the same build as
the connect and checkout pages); the site nav links to it ("Console"), and the old
`https://marsdata.ai/openskydive/console/<page>` redirects there permanently (301). An anonymous
visit goes through the website's normal sign-in and comes back. The layout is the MarsDataAI settings shell
(a grouped sidebar on the left, the page on the right), grouped like the MarsDataAI settings: Information, then
Settings. Profile, My orders and Appearance are the MarsDataAI settings pages themselves, with the same layout:

| Page | Path | Shows |
|---|---|---|
| Profile | `profile` | avatar and name, bind phone, bind email (shown masked, e.g. `b****@example.com`), set or change password, the user ID with a copy button, contact us (the support chat; when it cannot load, mail to `support@openskydive.bot`), sign out. Each step opens under `profile/` (`phone`, `email`, `…/verify`, `…/merge`, `password`) |
| Usage | `usage` | credits used of the plan's limit, daily credits and tokens for a date range, split by model and by key |
| API keys | `keys` | API keys (create, name, revoke; the secret is shown once) and the signed-in devices (sign one out) |
| Billing | `billing` | a Free card, then the plans: buy or extend one (checkout); the current plan and its end date, with Cancel subscription while a paid plan runs, or the scheduled move to Free and Resume once cancelled (see Cancelling below); the order history |
| My orders | `orders` | every order by day (paid, pending, expired), searchable by order number; `orders/<order_no>` opens one: a paid order's receipt, a pending order's pay sheet (time left, continue to Stripe Checkout, the page switches by itself once paid), an expired order's notice leading back to Billing |
| Memory | `memory` | long-term memory notes: add, edit, delete |
| Skills | `skills` | account skills (list, create, edit, enable/disable, delete) and built-in skills (read-only) |
| Appearance | `appearance` | light or dark, or follow the system; applies to the whole console and is kept in the browser |
| Logs | `logs` | log bundles the app uploaded for support to troubleshoot: list, open a file's text, delete. The name Files and the `files` path are reserved for the multi-device file index and self-evolving skills |

### User ID

Profile shows the account's user ID, the MarsDataAI account id (a UUID) by its first group, for example `7be031e2`;
the copy button copies the whole id. It is the same id every OpenSkydive record is filed under (devices and keys,
orders, usage, memory, skills, log uploads), so a user reads it to support and support finds the account, its usage
and its uploaded logs by it. The id only locates an account; it grants nothing, and every console call reads the
caller from the session.

### API keys

An API key is an `osd_…` token like a device token, created in the console instead of by signing in from the app.
It is stored hashed; the console shows the whole secret once, then only its first 8 characters. A key reaches
`POST /api/openskydive/v1/chat/completions` and `GET /api/openskydive/me` only (anything else answers 403
`forbidden`), is metered against the account's plan like the app, and works until revoked. Usage rows record the
device or key that made the call, so Usage can split by key.

### Console API

Calls carry the MarsDataAI web session (same origin), not a device token. Errors use the shape above; an `:id` that
is not the account's own answers 404 `not_found`. Dates are `YYYY-MM-DD` in the time zone `tz` (an IANA name,
default `UTC`); `to` defaults to today and `from` to 29 days before `to`; a range is at most 92 days (400
`invalid_range`, also when `from` is after `to`; a bad date or zone is 400 `invalid_query`).

| Call | Body | Answer |
|---|---|---|
| `GET /api/me/openskydive/account` | none | `{account}`, as `GET /api/openskydive/me` |
| `GET /api/me/openskydive/usage?from&to&tz` | none | `{from, to, tz, days: [{date, model, key_id, input_tokens, output_tokens, credits}], totals: {input_tokens, output_tokens, credits}, keys: [key]}`; `keys` holds every `key_id` in `days`, revoked ones too; `key_id` is null once its device row is gone |
| `GET /api/me/openskydive/keys` | none | `{keys: [key]}`, unrevoked only, newest first |
| `POST /api/me/openskydive/keys` | `{name}` (1–64 characters) | `{key, token}`; `token` is the only time the secret is sent; at most 50 unrevoked keys (409 `too_many_keys`) |
| `DELETE /api/me/openskydive/keys/:id` | none | `{ok: true}`; revokes an API key or signs a device out |
| `GET /api/me/openskydive/orders` | none | `{orders: [{order_no, plan, currency, amount, status, created_at, paid_at}]}`, newest first; `status` is `paid`, `pending` or `expired` (unpaid after its 60-minute Checkout) |
| `POST /api/me/openskydive/checkout` | `{plan, currency}` | `{url, order_no}` |
| `POST /api/me/openskydive/plan/cancel` | none | `{account}`; cancels the running paid plan (see Cancelling); 409 `no_paid_plan` without one (no plan, the trial, or one that ended); cancelling again keeps the first time |
| `DELETE /api/me/openskydive/plan/cancel` | none | `{account}`; takes the cancellation back; 409 `no_paid_plan` as above |
| `GET /api/me/openskydive/orders/:order_no` | none | `{order, account}`, as the device call; the checkout return page polls it |
| `GET /api/me/openskydive/memory` | none | `{notes: [{id, text, created_at}]}` |
| `POST /api/me/openskydive/memory` | `{notes: [{text}]}` | `{ids}` |
| `PATCH /api/me/openskydive/memory/:id` | `{text}` (1–4000 characters) | `{note}` |
| `DELETE /api/me/openskydive/memory/:id` | none | `{ok: true}` |
| `GET /api/me/openskydive/skills` | none | `{skills: [skill]}`, newest updated first |
| `POST /api/me/openskydive/skills` | `{name, triggers, body, enabled?}` (`enabled` defaults to `true`) | `{skill}`; at most 100 skills (409 `too_many_skills`), unique name per account (409 `duplicate_name`) |
| `PATCH /api/me/openskydive/skills/:id` | `{name?, triggers?, body?, enabled?}` | `{skill}`; unique name per account (409 `duplicate_name`) |
| `DELETE /api/me/openskydive/skills/:id` | none | `{ok: true}` |
| `GET /api/me/openskydive/logs` | none | `{uploads: [{id, reason, client, files: [{name, bytes}], bytes, created_at}]}` |
| `GET /api/me/openskydive/logs/:id` | none | `{upload}` with `files: [{name, text}]` |
| `DELETE /api/me/openskydive/logs/:id` | none | `{ok: true}`; support can no longer read it |

`key` is `{id, kind, name, prefix, created_at, last_used_at}`; `kind` is `device` (its `name` is the device name)
or `api_key`; `prefix` is null for a device signed in before API keys existed. In usage `keys` a key also carries
`revoked_at` (null while it works). An upload's `client` is the object the app sent with `POST /api/openskydive/logs`,
kept as sent (today `{app, macos}`; anything that is not an object reads `{}`). Deleting a file bundle or a note is
permanent.

## Plans

A plan lasts 30 days; buying again extends it and carries unspent credits over. Payment activates the plan
through the Stripe webhook or, if that is late, the first order poll that finds the session paid (see Payment below). `credits` count billed
hosted-model usage, 1 credit = US$0.01: Starter 300, Pro 4,500, Max 18,000. The hosted models are
`Mars-1.8 Ember` (default), `Mars-2.0 Flare` and `Mars-2.0 Blaze`, all with thinking level `low` unless the user
picks another. Model ids are these product names: the gateway maps each to the model behind it, and no response
names the vendor or its model id.

### Purchase page

Every way to buy in the apps (Settings > Account, the credits strip's Plans, `openskydive://plans`) opens one page
(`AccountPlansSheet.swift`, `PurchaseDialog.cs`): plan tabs, the picked plan's card, the payment ways and one pay button.
During the free trial the trial button leads and paying is the quiet second one. After the payment page opens the same
page waits for the order, then shows it paid or expired. Colours follow the website; motion follows Mars CRM's
subscribe page and stops under the system's Reduce Motion. The two apps keep the same layout, copy and timing.

- The page keeps one height while it goes from choosing to waiting to paid: the old content fades out before the new one
  fades in, and the pay button stays where it is. The macOS window appears once the account is known, so it never resizes
  in view.
- A failed checkout says so in the interface's language in the line under the button. The service's own message is
  English and is never shown.
- Another plan than the running one starts a new 30 days, and the days left are lost. The page says so above the pay
  button, as the website's order does: the payment page that opens next does not.
- The card's flame and its benefit icons are the website's plan card (`site/pricing-field.js`, `site/pricing.css`).

### Payment

As in Mars CRM, the order is polled, not guessed. `POST /account/checkout` answers `{url, order_no}` and the service
watches that order (`src/account/orders.js`): `GET /api/openskydive/orders/:order_no` every 3 s for 10 minutes, then
every 15 s, for 65 minutes in all (Checkout lives 60), surviving a restart (`pending_order` in `account.json`). The
server settles an order whose Stripe session already reads paid on that read, so a late webhook costs nothing. A paid
answer carries the account, so the plan, its credits and the hosted models switch on at once, with no Refresh. `GET
/account` reports `pending_order` while it waits and `paid_order` for 10 minutes after; Settings > Account shows both.
Stripe returns the buyer to `<base>/openskydive/checkout/<order_no>?stripe=success|cancel`, which polls the same order and
says when the plan is active.

### Cancelling

Billing works like ChatGPT's cancel flow: the catalog opens with a Free card (the app with the user's own model key,
no hosted models or credits), and while a paid plan runs its button, Switch to Free, and Cancel subscription under
the current plan open one confirmation. A plan is a one-time 30-day purchase, so nothing renews and cancelling
refunds nothing: the plan keeps its credits and hosted models until `plan_ends_at`, then the account has no plan.
`account.plan_cancelled_at` records the choice (null otherwise); Resume clears it, and so does the next paid order.
The trial cannot be cancelled; it ends by itself.

### Free trial

Every account gets one free trial: plan `trial`, 30 days, 2,000 credits, metered like a paid plan. The server grants
it on the first read of the account (the sign-in exchange, `GET /api/openskydive/me` or the web console), so the
sign-in answer already carries `plan: "trial"` and a `gateway`, and the hosted models work at once. It is granted once
per account and never returns after it ends. It is not sold, so `GET /api/openskydive/plans` does not list it; buying a
plan during the trial carries the unspent trial credits over. A buyer who paid before the account was ever read (the
website's pricing page goes straight to checkout) still gets it: the grant adds the trial's credits to the running plan.

The trial is shown before any purchase (founder 2026-12-18, after the first buyers paid without knowing it existed):
the app's Account page and plans sheet and the website's pricing page say that new accounts get 2,000 free credits for
30 days; signed out, the plans sheet's main button starts the trial (sign-in), and during the trial it shows the credits
left and the end date, keeps "Keep using the free trial" as the main button and says what each plan adds ("Adds only 300
credits to the 1,996 you have"). A plan is a one-time 30-day purchase: the app says it ends, never that it renews.

### Credits strip

When less than half of the running plan's credits are left (`credits.used` of `credits.limit`, trial included), the
command bar on macOS and Windows shows a strip under its status row (`CreditsStrip.swift`, `CreditsWatch.swift`; founder 2026-12-19,
after Skydive's limit strip): a ring and "45% of credits left" ("45% of free trial credits left" during the trial,
"Credits used up · hosted models paused" at zero), **Top up** and **Plans**. Top up opens checkout for the running paid
plan again (its credits are added to what is left, see Plans), or Starter during the trial; Plans opens the plans sheet
(also `openskydive://plans`). The × hides the strip until the next step down (under 20 %, under 5 %, used up) or the
next purchase (a new `plan_ends_at`). Once the user has seen the strip (the bar closed while it showed, or the × was clicked), it rests for
24 hours whatever the share, so it does not nag; only "used up" comes back at once (founder 2026-12-19). Top up is a
white capsule with dark text. The service re-reads the account from the server only on `POST /account/refresh`,
so the app calls it when the bar opens (at most once a minute) and every 5 minutes while signed in. Signed out or with
no plan, nothing shows. Capture: `--show credits` (a 45 % Pro preview) or `--show credits-live` (the signed-in account as it is). The Windows app shows the same strip
(`CommandBar/CreditsWatch.cs`, `CreditsStrip.cs`, same launch options).

### Notices

The server can hold a one-time message for one account (credits added, a question from support), written by an
operator. A notice is `{id, kind, texts: {"en"|"zh-CN"|"zh-TW": {title, body}}, action, created_at}`; `action` is
`support_chat` (the window offers Chat with support, which opens the support chat) or null. The service pulls notices
with every account refresh and on the 5-minute skills poll, keeps them in `account.json` and reports them in
`GET /account` as `notices`; the app shows the first one once, in the interface language (Traditional Chinese, then
Simplified Chinese, then English), and `POST /account/notices/seen {id}` marks it seen on the server. A server
without the route answers 404, which reads as no notices.

### Approvals before hosted runs

On macOS a built-in run that would plan on a hosted model is refused before any model call while the native helper
lacks Accessibility or Screen Recording: `POST /agent`, `/agent/steer` and `/agent/task` answer 409
`{error, code: "permission", missing: ["accessibility" | "screen-recording"]}` (src/agent/permgate.js). A helper
started before the Screen Recording grant is restarted once and asked again, so a task right after the grant runs. The
command bar then shows the reason with an Allow button and opens the permissions page. Windows has no such approvals.

Prices are monthly. The server's `GET /api/openskydive/plans` is the source of truth; the website and the
app read it and show these values only while it cannot be reached.

| Plan | USD | CNY | For |
|---|---|---|---|
| `starter` | 1.9 | 12.9 | Trying hosted models on light daily tasks |
| `pro` | 26.9 | 179 | Everyday use across apps |
| `max` | 100 | 669 | Heavy, all-day automation |

## Mars Voice

A cloud voice input model that comes with every plan, the trial included: Settings > Voice and the command bar's
Voice capsule list it as "Mars Voice". It needs no setup: the first time a signed-in account includes it on a Mac
that still uses Apple dictation, the app switches to it; any later pick of the user's stands. While the account
does not include it (signed out, no plan) a Mac that picked it listens with Apple dictation.

The apps stream to the local service as for a local model (`/voice/stream?model=mars&locale=<BCP 47>&phrases=<the
vocabulary, comma-separated>`, Float32 16 kHz). The service holds the device token and relays the audio
(`src/voice/mars.js`) to `GET <base>/api/openskydive/v1/transcriptions/stream` (`account.voice.path`), a WebSocket with
`Authorization: Bearer <device token>`:

- Client: binary frames of 16 kHz mono 16-bit little-endian PCM (at most 16 KB each), then the text frame
  `{"type":"stop"}`.
- Server: `{"type":"ready"}`, then `{"type":"text","final","interim"}` as words settle (`final` is all settled text so
  far, `interim` follows it), then `{"type":"done","text"}` with the whole dictation, or `{"type":"error","error"}`.
- Refusals before the upgrade use the error shape above: 401 `unauthorized`, 402 `plan_required` or
  `credits_exhausted`, 503 `voice_unavailable`.

The service turns each newly settled part into one final segment of the local contract and the apps show its own
words for a refusal. Audio leaves the computer for the account server and is never stored. A dictation is billed
when it ends, by the recognized audio's length, in credits, as one usage row named `Mars Voice`.

## Mars-Live

Hosted live video for a running plan (founder 2026-12-19): Settings > Model > Live video offers "Mars-Live 1.0 · Cloud"
first in its Live model picker while the account has `live`, with no API key; the own-key Live models stay below it.
Picking it saves `agent.realtime: true` and `agent.provider: "openskydive-cloud-live"`, and no provider entry: the
service adds that provider in memory from `account.live` (`src/account/index.js` `applyProvider`), with `"realtime":
"mars-live"`, the account's model name and the device token, and removes it when the sign-in or the plan ends. It is
never the hosted chat planner (`hostedProvider` skips streaming providers); only Live video picks it. The command bar
capsule and the tray name it by its model, "Mars-Live 1.0"; a live planner on the user's own key reads "Gemini Live"
there (`src/status.js`), its model id only in the picker.

`account.live` is `{path, model}` while a plan runs and the server offers it, `null` otherwise. The planner
(`src/agent/realtime.js`) opens `GET <base><account.live.path>` as a WebSocket with `Authorization: Bearer <device
token>` (never in the URL). The client sends a `setup` first (the server
fixes the model and keeps only function tools), then `realtimeInput`, `clientContent` and `toolResponse`; the server
answers `setupComplete`, `serverContent`, `toolCall`, `toolCallCancellation`, `goAway`, `usageMetadata` and
`sessionResumptionUpdate`. Refusals come after the upgrade as a close frame with code 4000 + the HTTP status and the
message to show as its reason: 4401 sign in again, 4402 no plan or credits used up (the task ends with code
`no_plan`), 4403 an API key, 4503 unavailable. Each generation is billed in credits as it completes, as a usage row
named `Mars-Live 1.0`; a session that uses up the period's credits is closed with 4402. A server update closes an open
session with 1012 (1013 asks to try again); the planner then opens one new session with the run so far and asks the same
turn again (`src/agent/realtime.js` `turn`), so the task goes on. Credits already billed stay billed once.

## Deleting your data or your account

Settings > Account > **Delete data or account…** on macOS and Windows (founder 2026-12-22, issue #111) offers two
levels. Both need the "I understand this cannot be undone" box and a second confirmation, and both sign every device
and API key of the account out at once; this device then shows the signed-out page.

| | Delete my OpenSkydive data | Delete my account |
|---|---|---|
| When | at once | 7 days after the request (the cooling period); signing in again before then cancels it |
| Proof | the device token | a code sent to the account's confirmed email or phone (none when it has neither) |
| Deleted | devices and API keys, long-term memory, skills, uploaded logs, the usage log, notices, metered usage rows, pending sign-in codes, the signup source | the whole MarsDataAI account and every OpenSkydive record, the running plan with its unused credits included |
| Kept | the account, its orders (billing records), the running plan and its credits, and the one-time trial marker (so signing in again grants no second trial) | orders, as anonymous billing records without the account (number, plan, amount, payment reference, times); the payment provider (Stripe, Alipay, WeChat Pay) keeps its own records. The support contact (Intercom) and the analytics mirror are deleted after the purge |

The service routes (`src/account/deletion.js`): `POST /account/delete {scope: "data"}`, `POST /account/delete/code`, then
`POST /account/delete {scope: "account", code}`. Only a success signs this device out (the token, synced skills and memory
notes are cleared); a refusal (a wrong code, no network) keeps the sign-in so the user can try again.

The account level is the MarsDataAI account deletion (注销账号) with its seven-day cooling period: the server records the
request, the scheduled purge removes the account after the period, and its email and phone number are then free for a new
sign-up. A website sign-in, or approving Connect from the app, before the purge cancels the request; the account comes
back as it was. Nothing is refunded: a plan is a one-time 30-day purchase (Cancelling above).

Support answers "how do I delete my account" with these steps: open Settings > Account, click Delete data or account…,
pick the level, tick the box and confirm (for the whole account, enter the code from the email or SMS first).

## Log upload

Off until the user sends logs. Each upload is one action the user starts in Settings > Account, after a
sheet that lists what goes out: the service log (`openskydive.log`, last 2 MB), the MCP call log, the
`doctor` report, the app and macOS versions, and an optional note. Screenshots and accessibility trees are
never sent. The answer's `id` is what the user quotes to support.

When a tool of the built-in agent fails, the service log names the error class, the helper call and stage
(`ax`, `frame`, `png`, `ocr`, `hash` or an input op) and the helper's message, with window titles, file
names, paths, quoted text (typed input) and non-English text cut out (`src/agent/faildiag.js`). From a path or an
unclosed quote on, the message is dropped but for Windows error codes (`0x…`); a file name drops all of it. The usage
log keeps the class only.

### Diagnostics from the menu

The tray menu (Windows, `Shell/TrayDiagnostics.cs`) and the menu-bar menu (macOS, `MenuDiagnostics.swift`) carry two
items under Contact Support…, so a user can reach support while Settings does not open and without an account.
Both go through the service (`GET /account/diag-id`, `GET`/`POST /account/logs`); while the service is down the app
runs `openskydive logs --diag-id` or `openskydive logs [--preview]` instead (`src/account/offline-logs.js`).

- **Copy Diagnostic ID** copies the User ID while signed in, otherwise this install's own ID, `OSD-XXXX-XXXX`, made
  once and kept in `install-id` beside `account.json` (`src/account/diag.js`). Support finds an install's uploads by it.
- **Send Diagnostic Logs…** lists each file with its size, asks once, uploads, and copies the `OSL-…` code. Besides
  the files above it adds the Windows app's `crash.log` (last 64 KB) and, on macOS, the newest OpenSkydive crash
  report of the last 14 days (first 64 KB). `system.txt` and the upload's `client` carry the install ID.
- Every file, on both platforms, is scrubbed in the service before it leaves the machine (`scrub` in `diag.js`): keys
  and tokens, then the home folder (`~`), other users' folders (`/Users/<user>`, `C:\Users\<user>`), email addresses
  (`<email>`), the account name (`<user>`) and the computer name (`<host>`).
- Signed out, the upload uses this install's `osa_` token (Free credits without signing in), smaller (last 512 KB of
  the service log). The server takes an upload from an install token, limited per install and per network. A 401 is
  first taken for a stale token: the service drops it, asks for a fresh one and sends once more; only when the server
  refuses that one too do the apps say that sending without signing in is not available (`signed_out`).
- A refused upload leaves the service with a code (`uploadErrorCode` in `cloud.js`), decided by the server's `error`
  and, for a gateway's bare 413 or a proxy's 5xx page, by the HTTP status: `too_many_uploads` (429),
  `too_many_installs` (no new install token for this network today; signing in sends with the device token instead),
  `payload_too_large` (413), `unavailable` (5xx) and `unreachable` (no answer). The apps show their own translated
  words for each (`MenuDiagnostics.refusal`, `TrayDiagnostics.Refusal`), never the server's English message.

## Usage log

On while signed in; Settings > Account > "Share usage log" turns it off. Settings > Account also shows the User ID
(with Copy) that a user quotes to support. What it holds, and what it never holds: [usage-log.md](usage-log.md).

## Long-term memory

Off until the user turns it on. When on, the agent's 🔴 (user requests and preferences) and ✅ (finished
tasks) observations ([built-in-agent.md](built-in-agent.md)) are added to the account's memory, and the
newest notes are given to the planner at the start of each run. Settings > Memory holds the switch, lists the
notes newest first (12 at a time, searchable) and deletes any of them.

## Skills

A skill is a user playbook (`src/agent/playbooks.js`) managed in the web console (`/openskydive/console/skills`)
and synced to every signed-in Mac.

`skill` is `{id, name, triggers, body, enabled, created_at, updated_at}`:

- `name`: 1–64 characters (trimmed), unique per account (case-insensitive; 409 `duplicate_name`).
- `triggers`: 1–20 non-empty strings, each 1–64 characters (words that bring the skill into an instruction).
- `body`: 1–8000 characters of Markdown instructions.
- `enabled`: boolean; disabled skills stay in the console but are excluded from `GET /api/openskydive/skills`.

Device sync:

- While signed in, the local service pulls `GET /api/openskydive/skills` on startup, on sign-in, on Refresh,
  and periodically every 5 minutes (override with `OPENSKYDIVE_SKILLS_POLL_MS`).
- Synced skills are written as Markdown files (`---\ntriggers: ...\n---\n<body>`) into `<playbooks dir>/synced/`,
  never touching the user's own files in `<playbooks dir>/*.md`. Disabled or deleted skills are removed from
  `synced/`; signing out clears `synced/`.
- When matching playbooks, a local file in `<playbooks dir>/*.md` takes precedence over a synced skill with the
  same name (case-insensitive). Built-in skills (`skills/<name>/SKILL.md` with `playbook: true`) are read-only in
  the console and apply only when no user playbook (local or synced) matches.
- `GET /account` reports `skills_synced` (the number of synced skills on disk), shown in Settings > Account.

## Skills and Memory in Settings

Settings has two panes for what the agent knows beyond the current instruction: Skills and Memory. Both are for
signed-in users only. Signed out, the sidebar shows them dimmed with a lock, and opening one shows what signing in
unlocks and a sign-in button instead of the content; the service answers their routes with 401 `signed_out`.

Skills are shown with progressive disclosure, matching how the agent uses them (a skill enters a task only when the
instruction contains one of its triggers, so the agent reads only the guides that task needs):

1. The list: name and one-line description, grouped as My playbooks (`<playbooks dir>/*.md`), From my account
   (`synced/`) and Built-in (`skills/<name>/SKILL.md` with `playbook: true`), with a count of each.
2. Expanded: the triggers, the size, and whether a playbook of the same name replaces the skill.
3. Opened: the full text, read from the service only then.

The description is the header's `description:` line, else the body's first line of prose. Local service routes
(`src/account/skill-index.js`):

| Route | Answer |
|---|---|
| `GET /account/skills` | `{skills: [{id, name, description, source, triggers, overridden, chars}], playbook_dir}`; no body |
| `GET /account/skills/<id>` | one skill with its `body`; `id` is `<source>:<name>`, URL-encoded; 404 when unknown |
| `POST /account/skills/sync` | pulls the account's skills now: `{synced, status}` |
