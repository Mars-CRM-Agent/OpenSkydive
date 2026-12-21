import { existsSync } from 'node:fs';
import { hasModalInAX } from './local-guard.mjs';
import { evaluateToolCall, isBlockedApp, isChromiumBrowser, normalizeHttpUrl, normalizeSafeChromeUrl } from './safety.mjs';
import { trackMotionFrames } from './turn-budget.mjs';
const OPEN_URL_TOOL = {
  type: 'function',
  function: {
    name: 'open_url',
    description: 'Open an http/https website URL (or safe internal pages like chrome://dino/) directly in the active browser window. Much more reliable than typing into Chrome address bar and pressing Return.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Website URL, e.g. https://www.baidu.com or chrome://dino/' },
        app: { type: 'string', description: 'Browser app name, e.g. Google Chrome (default) or Safari' },
      },
      required: ['url'],
    },
  },
};

export function attachTools(run, {x,ui,audit,reloadConfig,approvalBroker,isStopping,desktop}) {
  const { rawAxByApp,lastClickedElByApp,moveCursorToAppWindow,openUrlInBrowser,runChromeInput,CHROME_INPUT_BIN } = desktop;
  function attachFastVerifier(run) {
    if (!run.verifier || typeof run.verifier.note !== 'function') return;
    const origNote = run.verifier.note.bind(run.verifier);
    const CHANGES = new Set(['click', 'type_text', 'press_key', 'scroll', 'draw']);
    run.verifier.note = (results) => {
      origNote(results);
      for (const r of results) {
        const nm = r?.call?.function?.name;
        const ok = !/^(error|failed|cancelled)/.test(r?.text ?? '');
        const hasFreshState = typeof r?.state === 'string' && r.state.length > 0;
        if (CHANGES.has(nm) && ok && hasFreshState && r.app) {
          const key = r.app.toLowerCase();
          if (run.verifier.unchecked.has(key)) {
            run.verifier.unchecked.delete(key);
            run.verifier.looked = true;
            audit({ type: 'de_verify_reuse', runId: run.id, app: r.app, tool: nm });
          }
        }
      }
    };
    if (typeof run.verifier.review === 'function') {
      const origReview = run.verifier.review.bind(run.verifier);
      run.verifier.review = async (tools, judge, answer = '') => {
        if (run.verifier.changed && !judge?.signal?.aborted) {
          for (const [key, st] of run.verifier.states?.entries?.() ?? []) {
            if (st?.changed && st?.now && !Buffer.isBuffer(st.now.image) && st.app) {
              try {
                const rawPng = await x.frame(st.app);
                const imgBuf = await run.shots.fit(st.app, rawPng);
                const axText = await x.ax(st.app);
                st.now = { state: axText || st.now.state, image: imgBuf };
                audit({ type: 'de_judge_snap', runId: run.id, app: st.app });
              } catch {}
            }
          }
        }
        return origReview(tools, judge, answer);
      };
    }
  }

  // Attach safety guardrails + modal occlusion guard to a run
  function attachSafety(run) {
    run.gate = async (name, args, signal) => {
      if (isStopping() || signal?.aborted) return 'cancelled: stopped by user';
      const safety = reloadConfig().safety ?? { enabled: true };
      const app = args?.app ?? '';
      if (app) ui.activeApp = app;

      // Pre-fetch AX text if needed for accurate button/field/pane inspection (use RAW AX for safety!)
      const appKey = String(app ?? '').toLowerCase();
      let axText = rawAxByApp.get(appKey) ?? run.latest.get(app) ?? '';
      const needFreshAx = app && ['click', 'type_text', 'press_key'].includes(name) && !isBlockedApp(app, safety);
      if (needFreshAx && (!axText || name === 'click')) {
        try {
          const freshDistilled = await x.ax(app);
          const freshRaw = rawAxByApp.get(appKey) ?? freshDistilled;
          if (typeof freshRaw === 'string' && freshRaw.length > 0) {
            // Guard against WKWebView "web dialog" leak if a modal popped since last observe!
            if (name === 'click' && Number.isInteger(args.element) && axText && !hasModalInAX(axText) && hasModalInAX(freshRaw)) {
              audit({ type: 'modal_blocked', runId: run.id, app, tool: name, element: args.element });
              return 'modal dialog appeared (web dialog/dialog/sheet); call observe again before clicking';
            }
            axText = freshRaw;
            run.latest.set(app, freshDistilled || freshRaw);
          }
        } catch { return 'blocked: unable to inspect the current application'; }
      }

      const verdict = evaluateToolCall({
        name, args, axText, safety, userInstruction: (run.said ?? []).join(' / '),
      });
      audit({ type: 'safety_eval', runId: run.id, tool: name, app, decision: verdict.decision, reason: verdict.reason ?? null, category: verdict.category ?? null });

      if (verdict.decision === 'block') {
        ui.detail = `安全护栏已拦截：${verdict.reason}`;
        return `blocked by safety guardrail: ${verdict.reason}`;
      }
      if (verdict.decision === 'confirm') {
        const res = await approvalBroker.request({
          category: verdict.category,
          reason: verdict.reason,
          summary: verdict.summary,
          app,
          tool: name,
        }, signal);
        if (!res.allowed) {
          return `user denied this sensitive action (${res.reason}); do not retry without asking`;
        }
        if (isStopping() || signal?.aborted) return 'cancelled: stopped by user';
      }
      return null;
    };
  }

  // Attach open_url tool + repeat-failure circuit breaker to each run
  function attachLiveTools(run) {
    const failCounts = new Map();
    const noteMotionFrame = trackMotionFrames();
    if (typeof run.tools === 'function') {
      const origTools = run.tools.bind(run);
      run.tools = () => {
        const list = origTools();
        if (list.some((t) => t?.function?.name === 'open_url')) return list;
        return [...list, OPEN_URL_TOOL];
      };
    }
    if (typeof run.exec === 'function') {
      const origExec = run.exec.bind(run);
      run.exec = async (call, signal, slot = 0) => {
        const name = call?.function?.name ?? '';
        let args = {};
        try { args = JSON.parse(call?.function?.arguments || '{}'); } catch {}
        const failKey = `${name}:${JSON.stringify(args)}`;

        if ((failCounts.get(failKey) ?? 0) >= 2) {
          audit({ type: 'repeat_failure_blocked', runId: run.id, tool: name, app: args?.app ?? null });
          return { call, text: 'error: this exact action already failed twice in this run; stop repeating it and use a different approach (for opening websites, call open_url) or explain the blocker honestly' };
        }

        if (name === 'open_url') {
          if (signal?.aborted || isStopping()) return { call, text: 'cancelled: stopped by user' };
          const browserApp = String(args.app ?? 'Google Chrome').trim() || 'Google Chrome';
          const rawUrl = String(args.url ?? '').trim();
          const safeChromeUrl = normalizeSafeChromeUrl(rawUrl);
          const normalizedUrl = normalizeHttpUrl(rawUrl) ?? safeChromeUrl;
          const denied = run.gate ? await run.gate('open_url', { app: browserApp, url: rawUrl }, signal) : null;
          if (signal?.aborted || isStopping()) return { call, text: 'cancelled: stopped by user' };
          const t0 = Date.now();
          ui.activeApp = browserApp;
          ui.steps++;
          ui.state = 'acting';
          const hostLabel = normalizedUrl ? (() => { try { return new URL(normalizedUrl).hostname || rawUrl.slice(0, 24); } catch { return rawUrl.slice(0, 24); } })() : rawUrl.slice(0, 24);
          ui.detail = `打开网址 ${hostLabel} → ${browserApp}`;
          audit({ type: 'tool_start', runId: run.id, tool: 'open_url', app: browserApp, url: normalizedUrl ?? rawUrl });

          if (denied || !normalizedUrl) {
            const msg = denied ? `error: ${denied}` : `error: invalid http/https or safe chrome:// URL (${rawUrl})`;
            failCounts.set(failKey, (failCounts.get(failKey) ?? 0) + 1);
            audit({ type: 'tool_end', runId: run.id, tool: 'open_url', state: 'failed', ms: Date.now() - t0, note: msg });
            return { call, text: msg };
          }
          try {
            moveCursorToAppWindow(browserApp, 'open_url', `打开 ${hostLabel}`);
            if (isChromiumBrowser(browserApp) && existsSync(CHROME_INPUT_BIN)) {
              await runChromeInput(['omnibox_go', browserApp, normalizedUrl]);
            } else if (safeChromeUrl) {
              throw new Error('chrome:// navigation requires chrome-input helper');
            } else {
              await openUrlInBrowser(browserApp, normalizedUrl);
            }
            await new Promise((r) => setTimeout(r, 800));
            let state = null;
            try {
              const ax = await x.ax(browserApp);
              if (typeof ax === 'string' && ax.length > 0) {
                state = ax;
                run.latest.set(browserApp, ax);
              }
            } catch {}
            if (state && run.verifier) {
              run.verifier.unchecked.delete(browserApp.toLowerCase());
              run.verifier.looked = true;
            }
            const note = `ok: opened ${normalizedUrl} in ${browserApp} (in the background)`;
            audit({ type: 'tool_end', runId: run.id, tool: 'open_url', state: 'done', ms: Date.now() - t0, note });
            return { call, app: browserApp, text: note, ...(state && { state }) };
          } catch (e) {
            const note = `error: ${e?.message ?? e}`;
            failCounts.set(failKey, (failCounts.get(failKey) ?? 0) + 1);
            audit({ type: 'tool_end', runId: run.id, tool: 'open_url', state: 'failed', ms: Date.now() - t0, note });
            return { call, app: browserApp, text: note };
          }
        }

        // Track exact clicked element index so virtual cursor hits real widget coordinates
        // (both on click and on the subsequent type_text/press_key into that field!).
        if (name === 'click' && args?.app && Number.isInteger(args.element)) {
          const appKey = String(args.app).toLowerCase();
          lastClickedElByApp.set(appKey, args.element);
          await moveCursorToAppWindow(args.app, 'click', args.option || '', args.element);
        }

        const res = await origExec(call, signal, slot);
        if (!signal?.aborted && isChromiumBrowser(args?.app)) noteMotionFrame(name, args, res);
        if (/^(error|failed):/i.test(res?.text ?? '')) {
          failCounts.set(failKey, (failCounts.get(failKey) ?? 0) + 1);
        }
        return res;
      };
    }
  }
  attachSafety(run);
  attachFastVerifier(run);
  attachLiveTools(run);
}
