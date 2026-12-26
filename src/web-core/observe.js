// Per-page diagnostics. Subscribe before navigation. No response bodies, headers or stack traces are stored.
export async function observePage(page, listener) {
  if (typeof listener !== "function") throw new TypeError("A page event listener is required");
  const pending = new Map();
  const waits = new Set();
  let stopped, unsubscribe;
  let changed = performance.now();

  function stop(reason = new Error("Page observation stopped")) {
    if (stopped) return;
    stopped = reason;
    unsubscribe?.();
    pending.clear();
    for (const wait of waits) wait.finish(reason);
  }
  function waitForIdle({ idleMs = 500, timeoutMs = 10000 } = {}) {
    if (stopped) return Promise.reject(stopped);
    if (!Number.isFinite(idleMs) || idleMs < 0 || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(new RangeError("Invalid network idle interval"));
    }
    return new Promise((resolve, reject) => {
      let timer;
      const start = performance.now();
      const timeout = setTimeout(() => finish(new Error("Network idle timeout")), timeoutMs);
      const entry = { finish, schedule };
      function finish(error) {
        clearTimeout(timer);
        clearTimeout(timeout);
        waits.delete(entry);
        if (error) reject(error);
        else resolve();
      }
      function schedule() {
        clearTimeout(timer);
        if (pending.size) return;
        const remaining = idleMs - (performance.now() - Math.max(start, changed));
        if (remaining <= 0) finish();
        else timer = setTimeout(schedule, Math.ceil(remaining));
      }
      waits.add(entry);
      schedule();
    });
  }
  function emit(event) {
    try { listener(event); }
    catch (error) { stop(error); }
  }
  function event(method, p) {
    if (stopped) return;
    const id = p.requestId;
    switch (method) {
      case "Network.requestWillBeSent": {
        const prior = pending.get(id);
        pending.set(id, { url: p.request.url, method: p.request.method });
        if (prior && p.redirectResponse) emit({ type: "finished", ...prior, status: p.redirectResponse.status });
        break;
      }
      case "Network.responseReceived":
        if (pending.has(id)) pending.get(id).status = p.response.status;
        return;
      case "Network.loadingFinished":
      case "Network.loadingFailed": {
        const req = pending.get(id);
        if (!req) return;
        pending.delete(id);
        if (method === "Network.loadingFailed") {
          if (p.canceled === true) req.canceled = true;
          emit({ type: "failed", ...req, error: p.errorText });
        } else emit({ type: "finished", ...req });
        break;
      }
      case "Runtime.exceptionThrown": {
        const d = p.exceptionDetails;
        emit({ type: "exception", text: d.exception?.description ?? d.text });
        return;
      }
      case "Runtime.consoleAPICalled":
        if (p.type === "error" || p.type === "assert") {
          const text = p.args.map(a => a.description ?? String(a.value)).join(" ");
          emit({ type: "console", text });
        }
        return;
      default: return;
    }
    changed = performance.now();
    for (const wait of waits) wait.schedule();
  }
  unsubscribe = page.ws.subscribe(page.sessionId, event, stop);
  try {
    await Promise.all([page.send("Network.enable"), page.send("Runtime.enable"), page.send("Inspector.enable")]);
    if (stopped) throw stopped;
    // Disabling domains here would disrupt other observers using this target.
    return { stop: () => stop(), waitForIdle };
  } catch (e) {
    stop(e);
    throw e;
  }
}
