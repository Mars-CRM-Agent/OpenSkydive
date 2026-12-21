// Why a website sign-in did not finish (docs/account.md "When a sign-in does not finish"). The website only
// sees that the user approved Connect; everything after (the browser's return to 127.0.0.1, the code exchange)
// happens on this machine. Each failure gets one service-log line and one `sign_in` usage event with ok false,
// held while signed out and sent with the sign-in that finally works (docs/usage-log.md). No code, verifier,
// state or e-mail is logged.
import { eventRecord } from "../telemetry/record.js";

// A newer sign-in link opened this long after an earlier one means the earlier one never came back.
const ABANDON_MS = 20_000;

// The stage and the usage-log error code (the server's list) of a callback failure.
export function classify(e) {
  if (e.code === "bad_state") return { stage: "link", code: "not_found" };
  if (e.code === "no_code" || e.stage === "website") return { stage: "website", code: "aborted" };
  if (e.code === "unreachable") return { stage: "network", code: "other" };
  if (e.status >= 400) return { stage: "exchange", code: "invalid_args" };
  return { stage: "exchange", code: "other" };
}

export class SignInLog {
  // account: the Account (log, usage, now); uptime (tests): seconds this service has run.
  constructor(account, { uptime = () => process.uptime() } = {}) {
    this.account = account;
    this.uptime = uptime;
  }

  event(code) {
    try { this.account.usage?.event(eventRecord({ name: "sign_in", failed: code })); } catch (e) { this.account.log(`account: sign-in event dropped: ${e.message}`); }
  }

  // A new link is opening: every earlier one still waiting never brought the browser back.
  opening(pending) {
    const now = this.account.now();
    for (const p of pending.values()) {
      if (p.reported || now - p.at < ABANDON_MS) continue;
      p.reported = true;
      this.account.log(`account: sign-in link opened ${Math.round((now - p.at) / 1000)} s ago never came back to 127.0.0.1:${this.account.port}; a new one is opening`);
      this.event("timeout");
    }
  }

  // Links dropped after STATE_TTL_MS without a return.
  expired(p) {
    if (p.reported) return;
    this.account.log(`account: sign-in link expired after ${Math.round((this.account.now() - p.at) / 60000)} min without the browser coming back to 127.0.0.1:${this.account.port}`);
    this.event("timeout");
  }

  // The browser came back and the sign-in failed: e is the AccountApiError callback threw.
  failed(e) {
    const { stage, code } = classify(e);
    const why = e.code === "bad_state"
      ? e.known ? "the link expired" : `the link is unknown to this service (up ${Math.round(this.uptime())} s): it restarted after the link opened, or the link came from another computer`
      : e.message;
    this.account.log(`account: sign-in failed at ${stage}: ${e.code ?? `http_${e.status}`}: ${why}`);
    this.event(code);
  }
}
