import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isBlockedApp, isChromiumBrowser, normalizeHttpUrl, normalizeSafeChromeUrl } from './safety.mjs';
import { browserKey } from './turn-budget.mjs';
import { distillAx, findOmniboxIndex, findSearchBoxIndex } from './ax-distiller.mjs';
export function attachDesktop({x,ui,audit,reloadConfig,CHROME_INPUT_BIN}) {
  // Real-time virtual cursor state + SSE broadcast for SkydiveBar's click-through overlay
  let cursorSeq = 0;
  let cursorState = { seq: 0, active: false, x: 0, y: 0, action: '', app: '', label: '', ts: 0 };
  let lastExactCursor = { at: 0, app: '', x: 0, y: 0 };
  const rawAxByApp = new Map();
  const lastClickedElByApp = new Map();
  const sseClients = new Set();

  function broadcastEvent(ev) {
    const frame = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of [...sseClients]) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function pushCursor({ x: cx, y: cy, action = 'act', app = '', label = '', active = true, pulse = true, exact = false }) {
    if (active && (!Number.isFinite(cx) || !Number.isFinite(cy))) return;
    cursorSeq += 1;
    cursorState = {
      seq: cursorSeq,
      active,
      x: Number.isFinite(cx) ? Math.round(cx) : cursorState.x,
      y: Number.isFinite(cy) ? Math.round(cy) : cursorState.y,
      action: String(action ?? ''),
      app: String(app ?? ''),
      label: String(label ?? '').slice(0, 48),
      pulse: !!pulse,
      ts: Date.now(),
    };
    if (active && exact) {
      lastExactCursor = { at: cursorState.ts, app: String(app ?? '').toLowerCase(), x: cursorState.x, y: cursorState.y };
    }
    broadcastEvent({ type: 'cursor', cursor: cursorState });
    if (active) {
      audit({ type: 'cursor_step', seq: cursorState.seq, x: cursorState.x, y: cursorState.y, action: cursorState.action, app: cursorState.app, label: cursorState.label, exact: !!exact });
    }
  }

  async function resolveElementCenter(app, index) {
    if (!app || !Number.isInteger(index)) return null;
    try {
      const r = await x.elementCentre(app, index);
      if (Array.isArray(r?.point) && Number.isFinite(r.point[0]) && Number.isFinite(r.point[1])) {
        return { x: r.point[0], y: r.point[1], label: r.label ?? '' };
      }
    } catch {}
    return null;
  }

  async function moveCursorToAppWindow(app, action, label = '', elementIndex = null) {
    if (!app || isBlockedApp(app, reloadConfig().safety ?? { enabled: true })) return;
    const appKey = String(app).toLowerCase();
    const rawAx = rawAxByApp.get(appKey) ?? '';

    // 1. Always prefer exact numeric element index via native.sock {"op":"element","index":...}
    let targetIdx = Number.isInteger(elementIndex) ? elementIndex : null;
    if (targetIdx === null) {
      if (action === 'open_url') targetIdx = findOmniboxIndex(rawAx);
      else if (action === 'type_text' || action === 'press_key') {
        targetIdx = lastClickedElByApp.get(appKey) ?? findSearchBoxIndex(rawAx) ?? findOmniboxIndex(rawAx);
      }
    }
    if (targetIdx !== null) {
      const pt = await resolveElementCenter(app, targetIdx);
      if (pt) {
        pushCursor({ x: pt.x, y: pt.y, action, app, label: label || pt.label, active: true, pulse: true, exact: true });
        return;
      }
    }

    // 2. Avoid rubber-banding back to a generic window/toolbar fallback right after an exact hit!
    if (lastExactCursor.app === appKey && Date.now() - lastExactCursor.at < 1200) {
      return;
    }
    if (action === 'observe') return; // Don't jump cursor to window center on silent AX reads.

    try {
      const wf = await x.windowFrame(app);
      if (!wf || !Number.isFinite(wf.x) || !Number.isFinite(wf.width)) return;
      const isUrl = action === 'open_url';
      const tx = wf.x + wf.width * (isUrl ? 0.35 : 0.5);
      const ty = wf.y + (isUrl ? Math.min(82, wf.height * 0.14) : wf.height * 0.45);
      pushCursor({ x: tx, y: ty, action, app, label, active: true, pulse: true, exact: false });
    } catch {}
  }

  // Wrap x.ax so Mars receives an index-preserving distilled AX tree (< STATE_CHARS=12000),
  // while rawAxByApp retains the full tree for safety checks, omnibox parsing, and login-wall detection.
  const origXAx = x.ax.bind(x);
  x.ax = async (app, full = true) => {
    const raw = await origXAx(app, full);
    if (typeof raw === 'string' && raw.length > 0) {
      rawAxByApp.set(String(app ?? '').toLowerCase(), raw);
      const distilled = distillAx(raw, { maxChars: 11500 });
      if (raw.length > distilled.length + 500) {
        audit({ type: 'ax_distilled', runId: ui.runId, app, rawChars: raw.length, outChars: distilled.length });
      }
      return distilled;
    }
    return raw;
  };

  function openUrlInBrowser(app, url) {
    return new Promise((resolve, reject) => {
      const args = ['-g', '-a', app, url];
      execFile('/usr/bin/open', args, { timeout: 10000 }, (err, _stdout, stderr) => {
        if (err) return reject(new Error(`open_url failed: ${stderr?.trim() || err.message}`));
        resolve();
      });
    });
  }

  function runChromeInput(args, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      execFile(CHROME_INPUT_BIN, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
        if (err) return reject(new Error(`chrome-input failed: ${stderr?.trim() || err.message}`));
        resolve(stdout.trim());
      });
    });
  }

  function extractRawOmniboxValue(axText) {
    if (typeof axText !== 'string' || !axText) return null;
    for (const line of axText.split('\n')) {
      if (!/(地址和搜索栏|address and search bar|omnibox)/i.test(line)) continue;
      const m = /\bValue:\s*(.+?)(?:,\s*(?:Secondary Actions|Help|Focused|Actions):|$)/i.exec(line);
      if (!m) continue;
      const candidate = m[1].trim().replace(/,+$/, '');
      if (!candidate) continue;
      return candidate;
    }
    return null;
  }

  function extractFocusedOmniboxUrl(axText) {
    const candidate = extractRawOmniboxValue(axText);
    if (!candidate || /\s/.test(candidate)) return null;
    const safeChrome = normalizeSafeChromeUrl(candidate);
    if (safeChrome) return safeChrome;
    const hasScheme = /^https?:\/\//i.test(candidate);
    if (!hasScheme && !/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|cn|org|net|io|ai|dev|gov|edu|co|me|tv|app|jp|uk|de|fr|hk|tw|info|biz|top|xyz|shop|store|site)(?:\/.*)?$/i.test(candidate)) {
      return null;
    }
    return normalizeHttpUrl(candidate);
  }

  // Patch x.key on this runtime only:
  //  - On Chromium browsers (Chrome/Edge/Brave/Arc):
  //      * Pressing Return/Enter in the omnibox: OSDNative types via AXValue which does NOT trigger
  //        Chrome Omnibox's `user_input_in_progress_` flag, so Chrome ignores Return even when focused!
  //        Use chrome-input `omnibox_go` (Cmd+L -> Cmd+V -> Return via CGEvent.postToPid on exact visible PID),
  //        which handles http/https, safe chrome:// pages (e.g. chrome://dino/), and omnibox search queries.
  //      * Pressing Return/Enter in-page or game keys (space/up/down/left/right): send real focused postToPid key
  //        via chrome-input so Chrome actually submits forms or jumps/ducks in web games.
  const origXKey = x.key.bind(x);
  x.key = async (app, key, repeat) => {
    if (isChromiumBrowser(app)) {
      key = browserKey(key);
      const k = String(key ?? '').trim().toLowerCase();
      const isSingle = !repeat || repeat <= 1;
      if (isSingle && (k === 'return' || k === 'enter' || k === 'kp_enter')) {
        const appKey = String(app ?? '').toLowerCase();
        let rawAx = rawAxByApp.get(appKey) ?? '';
        try {
          await x.ax(app);
          rawAx = rawAxByApp.get(appKey) ?? rawAx;
        } catch {}
        const omniIdx = findOmniboxIndex(rawAx);
        const lastEl = lastClickedElByApp.get(appKey);
        const onOmnibox = lastEl == null || lastEl === omniIdx;
        const omniVal = onOmnibox ? extractRawOmniboxValue(rawAx) : null;
        if (omniVal) {
          const lowerVal = omniVal.toLowerCase();
          const isDangerousScheme = /^(?:javascript|file|data|vbscript|blob):/i.test(omniVal)
            || (/^chrome:\/\//i.test(omniVal) && !normalizeSafeChromeUrl(omniVal));
          if (isDangerousScheme) {
            throw new Error(`blocked unsafe browser URL scheme in omnibox: ${omniVal.slice(0, 60)}`);
          }
          const safeUrl = extractFocusedOmniboxUrl(rawAx);
          if (safeUrl || !lowerVal.includes('://')) {
            const target = safeUrl ?? omniVal;
            audit({ type: 'chromium_omnibox_go', runId: ui.runId, app, target });
            moveCursorToAppWindow(app, 'open_url', `前往 ${target.slice(0, 28)}`, omniIdx);
            if (existsSync(CHROME_INPUT_BIN)) {
              await runChromeInput(['omnibox_go', app, target]);
            } else if (normalizeHttpUrl(target)) {
              await openUrlInBrowser(app, target);
            } else {
              await x.op('key', { app, key, route: 'skylight' });
            }
            await new Promise((r) => setTimeout(r, 700));
            return 'ok';
          }
        }
        if (existsSync(CHROME_INPUT_BIN)) {
          audit({ type: 'chromium_focused_key', runId: ui.runId, app, key: k });
          await runChromeInput(['key', app, 'return', '35']);
          return 'ok';
        }
      }
      if (isSingle && ['space', 'up', 'down', 'left', 'right'].includes(k) && existsSync(CHROME_INPUT_BIN)) {
        audit({ type: 'chromium_focused_key', runId: ui.runId, app, key: k });
        await runChromeInput(['key', app, k, '35']);
        return 'ok';
      }
      const r = await x.op('key', { app, key, ...(repeat > 1 && { repeat }), route: 'skylight' });
      return repeat > 1 ? (r?.pressed ?? 1) : 'ok';
    }
    return origXKey(app, key, repeat);
  };
  return { rawAxByApp,lastClickedElByApp,sseClients,moveCursorToAppWindow,pushCursor,
    get lastExactCursor() { return lastExactCursor; }, get cursorState() { return cursorState; },
    openUrlInBrowser,runChromeInput,CHROME_INPUT_BIN };
}
