// Why a website sign-in did not finish (docs/account.md "When a sign-in does not finish"). The website only
// sees that the user approved Connect; everything after (the browser's return to 127.0.0.1, the code exchange)
// happens on this machine. Each failure gets one service-log line and one `sign_in` usage event with ok false,
// held while signed out and sent with the sign-in that finally works (docs/usage-log.md). No code, verifier,
// state or e-mail is logged.
import { readFileSync } from "node:fs";
import { eventRecord } from "../telemetry/record.js";
import { lastRunEnd } from "./last-run.js";

const VERSION = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

// A newer sign-in link opened this long after an earlier one means the earlier one never came back.
const ABANDON_MS = 20_000;
// A link whose browser has not come back after this long is reported, though it still works (links.js LINK_LIFE_MS).
const NO_RETURN_MS = 10 * 60_000;
// A link an earlier run left is reported this long after the start at the earliest: a tab that retries may still land.
const RESUME_MS = 20_000;
const OSES = ["darwin", "win32", "linux"];

// The stage and the usage-log error code (the server's list) of a callback failure.
export function classify(e) {
  if (e.code === "bad_state") return { stage: "link", code: "not_found" };
  if (e.code === "no_code" || e.stage === "website") return { stage: "website", code: "aborted" };
  if (e.code === "unreachable") return { stage: "network", code: "other" };
  if (e.status >= 400) return { stage: "exchange", code: "invalid_args" };
  return { stage: "exchange", code: "other" };
}

// The report's error: `unreachable` carries the transport's code (api.js `why`) as `unreachable_<code>`, lower case
// and within the server's [a-z_]{1,40}, so its log names why the exchange never arrived (unreachable_econnreset,
// unreachable_timeouterror, unreachable_self_signed_cert_in_chain from a TLS-inspecting proxy). No address or text.
export function reportedCode(e) {
  if (e.code !== "unreachable" || !e.why) return e.code;
  const cause = String(e.why).toLowerCase().replace(/[^a-z]+/g, "_").replace(/^_+|_+$/g, "");
  return cause ? `unreachable_${cause}`.slice(0, 40).replace(/_+$/, "") : e.code;
}

// The failure report the callback page sends with navigator.sendBeacon (POST /api/openskydive/signin/report):
// the browser reaches the server even when this service cannot (a proxy only the browser uses), so the failure
// reaches the server's logs then too. `code` is the one-time code the website just issued to this browser; the
// server burns it on receipt. No state, verifier or e-mail is sent.
export function reportBeacon(e, params, { api, version = VERSION, os = process.platform } = {}) {
  if (!api) return null;
  const code = reportedCode(e);
  const error = /^[a-z_]{1,40}$/.test(code ?? "") ? code : "other";
  const body = { stage: classify(e).stage, error, version, os };
  if (params.get("code")) body.code = params.get("code");
  if (e.challenge) body.challenge = e.challenge;
  return { url: `${api.replace(/\/+$/, "")}/api/openskydive/signin/report`, body };
}

export class SignInLog {
  // account: the Account (log, usage, now); uptime (tests): seconds this service has run.
  // noReturnMs (tests): how long watch() waits for the browser.
  // resumeMs (tests): the earliest report of a link an earlier run left.
  constructor(account, { uptime = () => process.uptime(), noReturnMs = NO_RETURN_MS, resumeMs = RESUME_MS } = {}) {
    this.account = account;
    this.uptime = uptime;
    this.noReturnMs = noReturnMs;
    this.resumeMs = resumeMs;
  }

  // When the browser has not come back after noReturnMs, log it and tell the server itself: the callback page, which
  // reports every other failure, never loaded, so without this the server sees an approved code that nobody
  // exchanged and nothing else. The link keeps working: a user still signing up on the website finishes later.
  // `ended`: set for a link an earlier run opened (resume).
  watch(links, state, { after = this.noReturnMs, ended } = {}) {
    const timer = setTimeout(() => {
      const p = links.get(state);
      if (!p || p.told) return;
      p.told = true;
      this.waiting(p, "still open");
      p.reported = true;
      links.save(); // a later start must not report it again
      this.report(p, { ended });
    }, after);
    timer.unref?.();
  }

  // At service start: the links an earlier run opened on this port and never reported. That run's timers ended with
  // it, so an app that was gone when the browser came back left an approved code and no word of why.
  resume(links, logDir) {
    for (const [state, p] of links.entries()) {
      if (p.reported || p.redirect !== this.account.redirectUri()) continue;
      const after = Math.max(this.resumeMs, p.at + this.noReturnMs - this.account.now());
      this.watch(links, state, { after, ended: lastRunEnd(logDir, p.at) });
    }
  }

  // POST /api/openskydive/signin/report from the service: stage link, error no_return, named by the link's challenge.
  // A link of an earlier run carries how that run ended as the version's build metadata: `0.1.75+restart.quit`.
  report(p, { version = VERSION, os = process.platform, ended } = {}) {
    const body = { challenge: p.challenge, stage: "link", error: "no_return", version: ended ? `${version}+restart.${ended}` : version, ...(OSES.includes(os) && { os }) };
    return this.account.api.call("POST", "/api/openskydive/signin/report", { body, timeoutMs: 10_000 })
      .then(() => this.account.log("account: told the server the sign-in link has not come back"))
      .catch((e) => this.account.log(`account: sign-in report not sent: ${e.message}`));
  }

  event(code) {
    try { this.account.usage?.event(eventRecord({ name: "sign_in", failed: code })); } catch (e) { this.account.log(`account: sign-in event dropped: ${e.message}`); }
  }

  // A new link is opening: every earlier one still waiting never brought the browser back.
  opening(links) {
    const now = this.account.now();
    for (const p of links.values()) {
      if (p.reported || now - p.at < ABANDON_MS) continue;
      p.reported = true;
      this.account.log(`account: sign-in link opened ${Math.round((now - p.at) / 1000)} s ago never came back to 127.0.0.1:${this.account.port}; a new one is opening`);
      this.event("timeout");
    }
  }

  // Links dropped at the end of their life without a return.
  expired(p) { this.waiting(p, "expired"); }

  waiting(p, what) {
    if (p.reported) return;
    this.account.log(`account: sign-in link ${what} after ${Math.round((this.account.now() - p.at) / 60000)} min without the browser coming back to 127.0.0.1:${this.account.port}`);
    this.event("timeout");
  }

  // The browser came back and the sign-in failed: e is the AccountApiError callback threw.
  failed(e) {
    const { stage, code } = classify(e);
    const why = e.code === "bad_state"
      ? e.known ? "the link expired" : `the link is unknown to this service (up ${Math.round(this.uptime())} s): the link was used already, or it came from another computer or another OpenSkydive`
      : `${e.message}${e.attempts > 1 ? ` (${e.attempts} tries)` : ""}`;
    this.account.log(`account: sign-in failed at ${stage}: ${e.code ?? `http_${e.status}`}: ${why}`);
    this.event(code);
  }
}
