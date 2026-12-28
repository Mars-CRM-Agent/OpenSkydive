// HTTP client for the account server's /api/openskydive/* calls (docs/account.md). Answers are
// JSON; a 4xx or 5xx becomes an Error carrying `status` and the server's `code`.

// Waits before each repeat of a call the server never answered (callReaching): three tries within the 60 s a
// browser waits for the callback page (3 x 15 s + 5 s), well inside the one-time code's 5 minutes.
export const REACH_DELAYS_MS = [1_000, 4_000];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class AccountApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `HTTP ${status}`);
    Object.assign(this, { status, code: code ?? `http_${status}` });
  }
}

export class AccountApi {
  constructor(base, fetchImpl = globalThis.fetch) {
    this.base = String(base).replace(/\/+$/, "");
    this.fetch = fetchImpl;
    // Set by the service (http.js): reads the proxy route again after a call that never reached the server
    // (src/net/proxy.js rerouteProxy), so the next call follows a VPN or proxy the user turned off or on.
    this.reroute = null;
  }

  async call(method, path, { token, body, timeoutMs = 15000 } = {}) {
    const headers = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res;
    try {
      res = await this.fetch(`${this.base}${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      // undici says only "fetch failed"; its cause (ECONNRESET, ECONNREFUSED, a timeout) says why.
      const why = e.cause?.code ?? e.cause?.message;
      const err = new AccountApiError(0, "unreachable", `account server unreachable: ${e.message}${why ? ` (${why})` : ""}`);
      // The transport's own code (ECONNRESET, UND_ERR_CONNECT_TIMEOUT, a certificate code) or a TimeoutError, for the
      // sign-in failure report (signin.js reportBeacon): the server cannot see why a call never reached it.
      err.why = e.cause?.code ?? (e.name === "TimeoutError" || e.name === "AbortError" ? e.name : undefined);
      if (this.reroute) await this.reroute(err).catch(() => {});
      throw err;
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
    if (!res.ok) throw new AccountApiError(res.status, data.error, data.message);
    return data;
  }

  // `call`, repeated after each wait in `delaysMs` while the server could not be reached (status 0, "unreachable":
  // no connection, a reset, a timeout). For a one-time exchange: a proxy or VPN that drops one connection must not
  // end the sign-in (seen on a Mac behind a VPN: the only token call never reached the server while the calls just
  // before and after did). A refusal from the server is never repeated. The last error carries `attempts`.
  async callReaching(method, path, opts = {}, { delaysMs = REACH_DELAYS_MS, sleep = wait, onRetry } = {}) {
    for (let attempt = 1; ; attempt++) {
      try { return await this.call(method, path, opts); } catch (e) {
        if (e.code !== "unreachable" || attempt > delaysMs.length) { e.attempts = attempt; throw e; }
        onRetry?.(e, attempt);
        await sleep(delaysMs[attempt - 1]);
      }
    }
  }
}
