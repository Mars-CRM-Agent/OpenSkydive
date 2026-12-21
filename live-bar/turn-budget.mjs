import { createHash } from 'node:crypto';

// Infinity is strictly internal to Mars Budget.take(). Use an explicit string
// on disk and on the wire so JSON never converts an unlimited budget to null.
export const DEFAULT_MAX_TURNS = Infinity;

export function maxTurnsFor(cfg) {
  const n = cfg?.safety?.maxTurns;
  if (n === undefined || n === 'unlimited') return DEFAULT_MAX_TURNS;
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('safety.maxTurns 必须为正整数或 unlimited');
  return n;
}

// Mars counts planner calls, not tools. A steer resets its internal Budget but
// the loop index and stats.turns keep growing. Judge and summary calls are free.
export class TurnProgress {
  turn = 0;
  compactions = 0;
  stopReason = null;
  constructor(maxTurns) { this.maxTurns = maxTurns === Infinity ? 'unlimited' : maxTurns; }

  planning(message) {
    if (message === 'steered') this.turn = 0;
    else if (!message || /^turn \d+$/.test(message)) this.turn++;
  }

  detail(text) {
    const count = this.maxTurns === 'unlimited' ? this.turn : `${this.turn}/${this.maxTurns}`;
    const memory = this.compactions ? ` · 已压缩 ${this.compactions} 次` : '';
    return this.turn ? `第 ${count} 轮${memory} · ${text}` : text;
  }

  // endMessage is set by Mars before the final event. Never infer the
  // stop condition from an answer written by the model or the tool count.
  finish(run, event, stopped) {
    const why = run?.endMessage ?? '';
    if (stopped || run?.result?.state === 'stopped') {
      this.stopReason = 'stopped';
      return '已急停';
    }
    if (event.ok) {
      this.stopReason = 'completed';
      return `完成（${this.turn} 轮 · ${event.tool_calls ?? 0} 步 · ${(event.ms / 1000).toFixed(1)}s）`;
    }
    if (why.startsWith('paused: ')) {
      if (why.includes('used its budget')) {
        this.stopReason = 'turn_limit';
        return `已达 ${this.maxTurns} 轮上限，输入「继续」可接着执行`;
      }
      if (why.includes('going in circles')) {
        this.stopReason = 'repeated_actions';
        return `第 ${this.turn} 轮暂停 · 重复操作未检测到变化`;
      }
      this.stopReason = 'failed_actions';
      return `第 ${this.turn} 轮暂停 · 连续多轮操作失败`;
    }
    if (why === 'not verified') {
      this.stopReason = 'not_verified';
      return `第 ${this.turn} 轮 · 结果校验未通过`;
    }
    this.stopReason = 'error';
    return `未完成 · ${String(event.text ?? '').slice(0, 80)}`;
  }
}

// Key names produced by browser-trained models. Leave all shortcuts alone.
export function browserKey(key) {
  const match = /^arrow(left|right|up|down)$/i.exec(String(key ?? '').trim());
  return match ? match[1].toLowerCase() : key;
}

// Budget.settle uses only the call and text state. A canvas can keep identical
// AX text through multiple key/observe cycles. Only include a screenshot the
// planner already requested directly after a successful motion key in that app.
// No extra capture, game-state parsing, key selection or timer-based IDs.
export function trackMotionFrames() {
  const pending = new Set();
  return (name, args, result) => {
    const app = String(args.app ?? '').trim().toLowerCase();
    const afterMotion = pending.delete(app);
    if (!app || !result?.text?.startsWith('ok:')) return;
    if (name === 'press_key' && /^(left|right|up|down|space)$/i.test(browserKey(args.key))) {
      pending.add(app);
    } else if (afterMotion && name === 'observe' && args.screenshot === true &&
               Buffer.isBuffer(result.image) && result.image.length) {
      const id = createHash('sha256').update(result.image).digest('hex').slice(0, 16);
      result.state = `${result.state ?? ''}\n[Screenshot ID: ${id}]`;
    }
  };
}
