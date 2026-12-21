import { randomUUID } from 'node:crypto';
export class ApprovalBroker {
  constructor({ timeoutMs = 60000, onEvent = () => {} } = {}) {
    this.timeoutMs = timeoutMs;
    this.onEvent = onEvent;
    this.pending = new Map(); // id -> { info, resolve, timer }
  }

  request(info, signal) {
    if (signal?.aborted) return Promise.resolve({ allowed: false, reason: 'stopped' });
    const id = randomUUID();
    const record = {
      id,
      category: info.category,
      reason: info.reason,
      summary: info.summary,
      app: info.app,
      tool: info.tool,
      createdAt: Date.now(),
      expiresAt: Date.now() + this.timeoutMs,
    };
    return new Promise((resolve) => {
      const finish = (allowed, reason) => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        signal?.removeEventListener('abort', onAbort);
        this.onEvent({ type: 'approval_resolved', id, allowed, reason });
        resolve({ allowed, reason });
      };
      const onAbort = () => finish(false, 'stopped');
      const timer = setTimeout(() => finish(false, 'timeout'), this.timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, { info: record, finish, timer });
      this.onEvent({ type: 'approval_needed', approval: record });
    });
  }

  decide(id, allowed) {
    const entry = this.pending.get(id);
    if (!entry) return false;
    entry.finish(!!allowed, allowed ? 'user_allowed' : 'user_denied');
    return true;
  }

  denyAll(reason = 'stopped') {
    for (const [id, entry] of [...this.pending.entries()]) {
      entry.finish(false, reason);
    }
  }

  list() {
    return [...this.pending.values()].map((e) => e.info);
  }
}
