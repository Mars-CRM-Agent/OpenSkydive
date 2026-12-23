// GET /events for a paired token (scope "events", contract §1, §3): only the bar sessions and runs that pairing started,
// plus its own {type:"bar"} events. While at least one such stream is open the pairing counts as connected; the
// approval gate (bar/runner.js) denies a step at once when it is not, and denies held steps when the last stream closes.
export class PairEvents {
  constructor(runs) {
    this.runs = runs;
    this.streams = new Map(); // token id -> Set(res)
    this.owned = new Map(); // token id -> Set(run id)
    this.closers = new Map(); // token id -> Set(fn)
  }

  own(tokenId, runId) {
    if (!this.owned.has(tokenId)) this.owned.set(tokenId, new Set());
    const set = this.owned.get(tokenId);
    set.add(runId);
    if (set.size > 100) set.delete(set.values().next().value);
  }

  owns(tokenId, runId) { return !!this.owned.get(tokenId)?.has(runId); }

  connected(tokenId) { return (this.streams.get(tokenId)?.size ?? 0) > 0; }

  onClose(tokenId, fn) {
    if (!this.closers.has(tokenId)) this.closers.set(tokenId, new Set());
    this.closers.get(tokenId).add(fn);
    return () => this.closers.get(tokenId)?.delete(fn);
  }

  /** Sends one event to every open stream of `tokenId`. */
  cast(tokenId, ev) {
    for (const res of this.streams.get(tokenId) ?? []) res.write(`data: ${JSON.stringify(ev)}\n\n`);
  }

  /** Ends every stream of a revoked pairing; held steps are denied by the close listeners. */
  drop(tokenId) {
    for (const res of [...(this.streams.get(tokenId) ?? [])]) res.end();
    this.closed(tokenId, null);
  }

  open(req, res, url, tokenId) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(": openskydive events\n\n");
    if (!this.streams.has(tokenId)) this.streams.set(tokenId, new Set());
    this.streams.get(tokenId).add(res);
    const raw = req.headers["last-event-id"] ?? url.searchParams.get("after");
    const after = raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : this.runs.seq;
    const off = this.runs.subscribe((ev) => {
      if (!ev.run_id || !this.owns(tokenId, ev.run_id)) return;
      const { seq, ...rest } = ev;
      res.write(`id: ${seq}\ndata: ${JSON.stringify(rest)}\n\n`);
    }, after);
    const beat = setInterval(() => res.write(": ping\n\n"), 15_000);
    beat.unref?.();
    const close = () => { clearInterval(beat); off(); this.closed(tokenId, res); };
    req.on("close", close);
    res.on("close", close);
  }

  closed(tokenId, res) {
    const set = this.streams.get(tokenId);
    if (res && set) set.delete(res);
    if (set?.size) return;
    for (const fn of [...(this.closers.get(tokenId) ?? [])]) fn();
  }
}
