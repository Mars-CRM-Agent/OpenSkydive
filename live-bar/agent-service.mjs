#!/usr/bin/env node
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { makeRuntime, applyLimits } from './runtime.mjs';
import { RunManager } from '../src/agent/runs.js';
import { ApprovalBroker, loadConfig } from './safety.mjs';
import { maxTurnsFor, TurnProgress } from './turn-budget.mjs';
import { attachRollingContext } from './rolling-context.mjs';
import { readModel, checkModel } from './model.mjs';
import { installTransport } from './transport.mjs';
import { attachDesktop } from './desktop.mjs';
import { attachTools } from './tools.mjs';
import { listen } from './ipc.mjs';

const LIVE_DIR = resolve(dirname(fileURLToPath(import.meta.url)));
const CHROME_INPUT_BIN = join(LIVE_DIR, 'chrome-input');

const helper = resolve(LIVE_DIR, '../native/build/OpenSkydiveNative.app');
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  execFileSync('codesign', ['--verify', '--strict', helper]);
  startService({ cfg:loadConfig(join(LIVE_DIR, 'config.json')), LOG_DIR:join(LIVE_DIR, 'logs') });
}

export function startService({cfg,LOG_DIR,executor,port=18642}) {

  const IPC_FILE = join(LOG_DIR, 'ipc.json');
  const AUDIT_LOG = join(LOG_DIR, 'actions.jsonl');
  const MARS_LOG_DIR = join(LOG_DIR, 'mars');
  mkdirSync(LOG_DIR, { recursive: true });
  mkdirSync(MARS_LOG_DIR, { recursive: true });

  function audit(event) {
    try {
      appendFileSync(AUDIT_LOG, JSON.stringify({ ts: new Date().toISOString(), type:event.type, runId:event.runId, ms:event.ms, decision:event.decision, turn:event.turn, compactions:event.compactions, stopReason:event.stopReason }) + '\n');
    } catch {}
  }


  if (cfg.safety?.enabled !== true || !['whitelist','blacklist'].includes(cfg.safety.mode) ||
      !Array.isArray(cfg.safety.allowedLocalActions) || !Array.isArray(cfg.safety.whitelistApps) ||
      !Array.isArray(cfg.safety.blacklistApps) || cfg.safety.maxTurns == null) {
    throw new Error('Invalid safety settings. Compare config.json with config.example.json');
  }
  const model = readModel(cfg.model);
  maxTurnsFor(cfg);
  // Only apply config edits after restart. An incomplete edit must not relax the policy.
  function reloadConfig() { return cfg; }
  let stopping = false;
  const isStopping = () => stopping;
  // Runtime status snapshot for SkydiveBar.app
  const ui = {
    phase: 'idle',        // idle | running | stopping
    state: 'idle',        // idle | planning | thinking | acting | awaiting_approval | done | stopped | error
    detail: '请输入指令，操作范围由本地配置决定',
    lastAnswer: '',
    startedAt: null,
    activeApp: null,
    runId: null,
    steps: 0,
    progress: new TurnProgress(maxTurnsFor(cfg)),
    modelReady: false,
    modelDetail: 'checking',
    modelCheckedAt: 0,
    nativeReady: false,
    nativeSession: 'unknown',
    nativeAccessibility: false,
    nativeScreenRecording: false,
    nativeCheckedAt: 0,
    pendingApproval: null,
  };

  const approvalBroker = new ApprovalBroker({
    timeoutMs: cfg.safety?.approvalTimeoutMs ?? 60000,
    onEvent: (ev) => {
      audit(ev);
      if (ev.type === 'approval_needed') {
        ui.pendingApproval = ev.approval;
        ui.state = 'awaiting_approval';
        ui.detail = `等待确认：${ev.approval.reason}`;
      } else if (ev.type === 'approval_resolved') {
        if (ui.pendingApproval?.id === ev.id) ui.pendingApproval = null;
        if (ui.phase === 'running') {
          ui.state = 'planning';
          ui.detail = ev.allowed ? '已允许，继续执行…' : `已拒绝（${ev.reason}）`;
        }
      }
    },
  });

  const transport = installTransport({model,ui,audit,isStopping});
  const {abortAllFetches} = transport;

  const rt = makeRuntime({cfg,model,helper,MARS_LOG_DIR,audit,executor});
  const x = rt.engine.x;
  const manager = new RunManager(rt);
  // Keep history in this process only. The upstream disk store can include instructions and answers.
  manager.memory.read = () => ({});
  manager.memory.write = () => {};
  manager.memory.reset = () => {};
  manager.threads.current = null;
  let stopGeneration = 0;

  const desktop = attachDesktop({x,ui,audit,reloadConfig,CHROME_INPUT_BIN});
  const {pushCursor,moveCursorToAppWindow} = desktop;
  let activeRun = null;
  let lastRunOk = null;
  let lastRunAt = 0;
  let forceNewThread = true;

  // Refresh cached native helper health (lightweight, max once/sec)
  async function refreshNativeHealth(force = false) {
    const now = Date.now();
    if (!force && now - ui.nativeCheckedAt < 1000) return;
    ui.nativeCheckedAt = now;
    try {
      const h = await x.client.call('health', {}, { timeoutMs: 2000 });
      ui.nativeSession = h.session ?? 'unknown';
      ui.nativeAccessibility = h.accessibility === true;
      ui.nativeScreenRecording = h.screenRecording === true;
      ui.nativeReady = h.session === 'active' && h.accessibility === true && h.screenRecording === true;
    } catch (e) {
      ui.nativeSession = 'offline';
      ui.nativeAccessibility = false;
      ui.nativeScreenRecording = false;
      ui.nativeReady = false;
    }
  }

  async function refreshModelHealth(force = false) {
    if (!force && Date.now() - ui.modelCheckedAt < 10000) return;
    ui.modelCheckedAt = Date.now();
    try {
      await checkModel(model);
      ui.modelReady = true;
      ui.modelDetail = 'ready';
    } catch (err) {
      ui.modelReady = false;
      ui.modelDetail = err.message;
    }
  }
  // Subscribe to Mars events for live UI status, virtual cursor & audit log
  manager.subscribe((e) => {
    if (e.run_id && e.run_id !== ui.runId) return;
    if (e.type === 'step') {
      const px = Number.isFinite(e.x) ? e.x : (Array.isArray(e.point) ? e.point[0] : NaN);
      const py = Number.isFinite(e.y) ? e.y : (Array.isArray(e.point) ? e.point[1] : NaN);
      const appKey = String(e.app ?? '').toLowerCase();
      // Skip Mars window-center fallback when we just placed the cursor on the exact element index!
      if (desktop.lastExactCursor.app === appKey && Date.now() - desktop.lastExactCursor.at < 1200) {
        return;
      }
      if (Number.isFinite(px) && Number.isFinite(py)) {
        pushCursor({ x: px, y: py, action: e.action ?? 'act', app: e.app ?? '', label: e.label ?? '', active: true, pulse: true, exact: false });
      } else if (e.app) {
        moveCursorToAppWindow(e.app, e.action ?? 'act', e.label ?? '');
      }
    } else if (e.type === 'status') {
      if (e.state === 'planning') {
        ui.progress.planning(e.message);
        ui.state = 'planning';
        ui.detail = e.message === 'wrapping up' ? '正在整理进度…'
          : e.message === 'verifying' ? '正在检查结果…'
          : !e.message || /^turn \d+$/.test(e.message) ? '规划中…' : `规划中（${e.message}）…`;
      } else if (e.state === 'thinking') {
        ui.state = 'thinking';
        ui.detail = '模型推理中…';
      } else if (e.state === 'acting') {
        ui.state = 'acting';
        ui.detail = `正在执行：${e.message ?? ''}`;
      }
    } else if (e.type === 'tool') {
      if (e.args?.app) ui.activeApp = e.args.app;
      if (e.state === 'started') {
        ui.steps++;
        ui.state = 'acting';
        ui.detail = `执行 ${e.name}${e.args?.app ? ` → ${e.args.app}` : ''}`;
        if (e.args?.app && ['observe', 'open_app', 'activate_app', 'type_text', 'press_key'].includes(e.name)) {
          const hint = e.name === 'press_key' ? (e.args?.key ?? '') : '';
          moveCursorToAppWindow(e.args.app, e.name, hint);
        }
        audit({ type: 'tool_start', runId: e.run_id, tool: e.name, app: e.args?.app ?? null });
      } else {
        audit({ type: 'tool_end', runId: e.run_id, tool: e.name, state: e.state, ms: e.ms, note: e.note });
      }
    } else if (e.type === 'final') {
      ui.phase = 'idle';
      ui.state = e.ok ? 'done' : (stopping ? 'stopped' : 'error');
      ui.lastAnswer = e.text ?? '';
      ui.pendingApproval = null;
      lastRunOk = !!e.ok;
      lastRunAt = Date.now();
      ui.detail = ui.progress.finish(activeRun, e, stopping);
      audit({ type: 'run_final', runId: e.run_id, ok: e.ok, ms: e.ms, turns: e.turns, ...ui.progress, toolCalls: e.tool_calls, text: String(e.text ?? '').slice(0, 500) });
      pushCursor({ active: false, action: e.ok ? 'done' : 'idle', app: ui.activeApp ?? '', label: e.ok ? '完成' : (stopping ? '已停止' : '未完成'), pulse: false });
      stopping = false;
    }
  });

  async function startOrSteer(instruction) {
    const text = String(instruction ?? '').trim();
    if (!text) return { ok: false, error: 'empty_instruction' };
    const generation = stopGeneration;
    await Promise.all([refreshNativeHealth(true), refreshModelHealth(true)]);
    if (stopping || generation !== stopGeneration) return {ok:false,error:'cancelled'};
    if (!ui.modelReady) {
      ui.state = 'error';
      ui.detail = `模型未就绪（${ui.modelDetail}），请核对服务地址、模型名和密钥`;
      return { ok: false, error: 'model_not_ready', detail: ui.modelDetail };
    }
    if (!ui.nativeReady) {
      ui.state = 'error';
      ui.detail = ui.nativeSession === 'locked'
        ? 'Mac 屏幕当前已锁定，请先解锁再执行桌面操作'
        : `原生桌面权限未就绪（session=${ui.nativeSession}, ax=${ui.nativeAccessibility}, sr=${ui.nativeScreenRecording}）`;
      return { ok: false, error: 'native_not_ready', session: ui.nativeSession };
    }

    // Steer if a run is currently active!
    if (activeRun && !activeRun.result) {
      approvalBroker.denyAll('steered');
      abortAllFetches('steered');
      manager.steer(activeRun.id, text);
      audit({ type: 'run_steer', runId: activeRun.id, text });
      ui.detail = '已改口，正在重新规划…';
      return { ok: true, steered: true, runId: activeRun.id };
    }

    stopping = false;
    ui.phase = 'running';
    ui.state = 'planning';
    ui.detail = '已接收指令，正在规划…';
    ui.lastAnswer = '';
    ui.startedAt = Date.now();
    ui.activeApp = null;
    ui.steps = 0;
    ui.pendingApproval = null;

    const isResume = /^(继续|重试|再试|接着|continue|retry|resume)/i.test(text);
    const startFresh = forceNewThread || (!isResume && (lastRunOk === false || (lastRunAt > 0 && Date.now() - lastRunAt > 5 * 60 * 1000)));
    forceNewThread = false;
    const threadMode = startFresh ? 'new' : isResume ? 'same' : 'continue';
    const maxTurns = maxTurnsFor(reloadConfig());
    ui.progress = new TurnProgress(maxTurns);
    const run = manager.start(text, { provider: model.name, thread: threadMode, maxTurns });
    const liveMaxContext = transport.context;
    applyLimits(run, liveMaxContext);
    activeRun = run;
    ui.runId = run.id;
    attachRollingContext(run, info => {
      ui.progress.compactions++;
      audit({ type: 'history_compacted', runId: run.id, ...ui.progress, ...info });
    });

    attachTools(run,{x,ui,audit,reloadConfig,approvalBroker,isStopping,desktop});
    audit({ type: 'run_start', runId: run.id, instruction: text, thread: threadMode, maxTurns: ui.progress.maxTurns });

    run.done.catch((err) => {
      audit({ type: 'run_error', runId: run.id, error: String(err?.message ?? err) });
      if (ui.runId === run.id) {
        ui.phase = 'idle';
        ui.state = stopping ? 'stopped' : 'error';
        ui.detail = stopping ? '已急停' : `错误：${String(err?.message ?? err).slice(0, 120)}`;
        ui.pendingApproval = null;
        stopping = false;
      }
    });
    return { ok: true, runId: run.id };
  }

  function emergencyStop(source = 'user') {
    const t0 = performance.now();
    stopGeneration++;
    stopping = true;
    approvalBroker.denyAll('stopped');
    const abortedFetches = abortAllFetches('emergency_stop');
    if (activeRun && !activeRun.result) {
      try { manager.stop(activeRun.id); } catch {}
    }
    ui.phase = 'stopping';
    ui.state = 'stopped';
    ui.pendingApproval = null;
    ui.detail = `已急停（断开 ${abortedFetches} 个在途请求）`;
    const stopMs = Math.round((performance.now() - t0) * 100) / 100;
    audit({ type: 'emergency_stop', source, runId: ui.runId, abortedFetches, stopMs });
    // Ensure phase returns to idle quickly even if no run was active.
    setTimeout(() => {
      if (!activeRun || activeRun.result) {
        ui.phase = 'idle';
        stopping = false;
      }
    }, 120);
    return { ok: true, abortedFetches, stopMs };
  }

  return listen({port,IPC_FILE,ui,audit,x,desktop,approvalBroker,refreshNativeHealth,refreshModelHealth,
    startOrSteer,emergencyStop,reset() { manager.resetMemory(); desktop.rawAxByApp.clear(); desktop.lastClickedElByApp.clear(); forceNewThread = true; lastRunOk = null; }});
}
