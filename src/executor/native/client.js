// JSON-lines client for the native helper's Unix socket (docs/native-executor.md). One connection
// is shared by all calls; replies are matched by id, so calls may overlap. A dropped connection
// fails its pending calls and the next call reconnects. When the socket is absent or refuses,
// `launch` (if given) starts the helper and the client waits for the socket to answer.
// `launch` may resolve with {exited}, a promise of the helper's exit: a helper that exits with an
// error fails the call at once; a clean exit (another instance holds the lock) waits CLEAN_EXIT_MS
// for that instance's socket. `hint` (if given) adds a cause to a failed launch; `onLaunch` hears
// each launch's outcome (an error, or null once the helper answered).
// `verify` (if given) runs on each new connection; when it resolves true it has stopped a helper
// that must not serve (a stale build), and the client waits for it to go and connects again.
import { createConnection } from "node:net";

const CLEAN_EXIT_MS = 1000;

export class ConnectionLost extends Error {
  constructor(msg) { super(msg); this.code = "ECONNLOST"; }
}

export class NativeClient {
  constructor({ path, launch = null, verify = null, killPid = (pid) => process.kill(pid, "SIGTERM"), log = () => {}, launchWaitMs = 15000, retryMs = 150, hint = () => null, onLaunch = () => {} }) {
    this.path = path;
    this.launch = launch;
    this.verify = verify;
    this.killPid = killPid;
    this.log = log;
    this.launchWaitMs = launchWaitMs;
    this.retryMs = retryMs;
    this.hint = hint;
    this.onLaunch = onLaunch;
    this.sock = null;
    this.opening = null;
    this.pending = new Map();
    this.nextId = 0;
    this.buf = "";
    this.screenRetriedPids = new Set();
  }

  get connected() { return !!this.sock && !this.sock.destroyed; }

  // Connect, launching the helper once when nothing listens.
  async open({ launch = true } = {}) {
    if (this.connected) return this.sock;
    this.opening ??= (async () => {
      const s = await this.connect(launch);
      if (!this.verify || !(await this.verify(this))) return s;
      await gone(s, this.launchWaitMs);
      return this.connect(launch);
    })().finally(() => { this.opening = null; });
    return this.opening;
  }

  // Dial the socket; when nothing listens, launch the helper and wait for it to answer.
  async connect(launch) {
    try {
      return this.attach(await dial(this.path));
    } catch (e) {
      if (!launch || !this.launch || !["ENOENT", "ECONNREFUSED"].includes(e.code)) throw e;
    }
    try {
      const s = await this.awaitLaunch();
      this.onLaunch(null);
      return s;
    } catch (e) {
      const why = this.hint();
      const err = why ? new Error(`${e.message}; ${why}`) : e;
      this.onLaunch(err);
      throw err;
    }
  }

  async awaitLaunch() {
    const t0 = Date.now();
    let exit = null;
    const handle = await this.launch();
    handle?.exited?.then((r) => { exit = { ...r, at: Date.now() }; });
    for (;;) {
      try {
        const s = this.attach(await dial(this.path));
        this.log(`native: helper answered ${Date.now() - t0} ms after launch`);
        return s;
      } catch (e) {
        if (exit && (exit.code !== 0 || Date.now() - exit.at > CLEAN_EXIT_MS)) throw exitError(this.path, exit);
        if (Date.now() - t0 > this.launchWaitMs) throw new Error(`native helper did not open ${this.path} within ${this.launchWaitMs} ms after launch (${e.code ?? e.message})`);
        await new Promise((r) => setTimeout(r, this.retryMs));
      }
    }
  }

  attach(sock) {
    this.sock = sock;
    this.buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (d) => this.data(d));
    sock.on("error", (e) => this.log(`native: socket error ${e.message}`));
    sock.on("close", () => {
      if (this.sock === sock) this.sock = null;
      this.failAll(new ConnectionLost("native helper connection closed"));
    });
    return sock;
  }

  data(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { this.log(`native: unparsable reply ${line.slice(0, 200)}`); continue; }
      const p = this.pending.get(msg.id);
      if (!p) continue; // late reply to a call that timed out
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg);
      else p.reject(Object.assign(new Error(`native ${p.op}: ${msg.error ?? "failed"}`), { native: msg.error ?? "", ...(msg.code && { code: msg.code }) }));
    }
  }

  failAll(err) {
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
  }

  // One request. Rejects on {ok:false}, on timeout, or when the connection drops first.
  async call(op, args = {}, { timeoutMs = 30000, launch = true, signal, _screenRetried = false } = {}) {
    signal?.throwIfAborted();
    const sock = await this.open({ launch });
    signal?.throwIfAborted();
    try {
      return await this.send(sock, op, args, timeoutMs, signal);
    } catch (err) {
      // macOS caches CGPreflightScreenCaptureAccess() per process: if the helper started before the user
      // granted Screen Recording, restart it once so the relaunched helper picks up the new grant.
      if (!_screenRetried && launch && op !== "health" && err?.native === "permission: screen-recording") {
        const restarted = await this.restartForScreenGrant(sock);
        if (restarted) return this.call(op, args, { timeoutMs, launch, signal, _screenRetried: true });
      }
      throw err;
    }
  }

  send(sock, op, args, timeoutMs, signal) {
    const id = ++this.nextId;
    // The pipe reader handles cancellation out of band. Keep the original request
    // pending until the worker has released any pressed button and left its lane.
    const cancel = () => {
      if (signal && !sock.destroyed && this.pending.has(id)) sock.write(JSON.stringify({ op: "cancel", cancel_id: id }) + "\n");
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cancel();
        this.pending.delete(id);
        reject(Object.assign(new Error(`native ${op} timed out after ${timeoutMs} ms`), { code: "ETIMEDOUT" }));
      }, timeoutMs);
      this.pending.set(id, { op, resolve, reject, timer });
      signal?.addEventListener("abort", cancel, { once: true });
      sock.write(`${JSON.stringify({ id, op, ...args, ...(signal && { cancellable: true }) })}\n`);
    }).finally(() => signal?.removeEventListener("abort", cancel));
  }

  async restartForScreenGrant(sock) {
    let pid;
    try { pid = (await this.send(sock, "health", {}, 3000)).pid; } catch { return false; }
    if (!Number.isInteger(pid) || pid <= 0 || this.screenRetriedPids.has(pid)) return false;
    this.screenRetriedPids.add(pid);
    this.log(`native: helper pid ${pid} reported permission: screen-recording; restarting once to refresh TCC grant`);
    try { this.killPid(pid); } catch { return false; }
    await gone(sock, this.launchWaitMs);
    return true;
  }

  close() {
    const s = this.sock;
    this.sock = null;
    this.failAll(new ConnectionLost("native client closed"));
    if (s) s.destroy();
  }
}

// Resolves once sock has closed (its helper exited), or after ms.
function gone(sock, ms) {
  if (sock.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    sock.once("close", () => { clearTimeout(t); resolve(); });
  });
}

function exitError(path, { code, signal, detail }) {
  const how = signal ? `signal ${signal}` : `code ${code}`;
  return new Error(`native helper exited (${how}) before opening ${path}${detail ? `: ${detail}` : ""}`);
}

function dial(path) {
  return new Promise((resolve, reject) => {
    const s = createConnection(path);
    s.once("connect", () => { s.removeListener("error", reject); resolve(s); });
    s.once("error", reject);
  });
}
