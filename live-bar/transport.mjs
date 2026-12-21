import {randomUUID} from 'node:crypto';
import { fitRequestPayload, parseContextError } from './context-guard.mjs';
export function installTransport({model,ui,audit,isStopping}) {
  const activeFetches = new Set();
  const nativeFetch = globalThis.fetch;
  let liveMaxContext = model.contextTokens;
  function responseWithText(res, text) {
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(text, { status: res.status, statusText: res.statusText, headers });
  }

  globalThis.fetch = async (url, options = {}) => {
    const s = String(url);
    if (s === model.baseUrl + '/chat/completions') {
      if (isStopping()) throw new Error('emergency_stop');
      const ctl = new AbortController();
      activeFetches.add(ctl);
      const sig = options.signal ? AbortSignal.any([options.signal, ctl.signal]) : ctl.signal;
      const isChat = /\/chat\/completions(?:\?|$)/.test(s)
        && String(options.method ?? 'GET').toUpperCase() === 'POST'
        && typeof options.body === 'string';
      try {
        if (!isChat) {
          const headers = { ...(options.headers ?? {}), 'X-Client-Request-Id': randomUUID() };
          return await nativeFetch(url, { ...options, headers, signal: sig, redirect: 'error' });
        }

        const parsedBody = JSON.parse(options.body);
        const baseHeaders = { ...(options.headers ?? {}) };
        delete baseHeaders['content-length'];
        delete baseHeaders['Content-Length'];


        let fit = fitRequestPayload(parsedBody, liveMaxContext, { minMaxTokens: 256, safetyMargin: 128, minStep: 0 });
        if (fit.changed) {
          audit({
            type: 'context_fit',
            runId: ui.runId,
            step: fit.step,
            actions: fit.actions,
            estPrompt: fit.estimatedPromptTokens,
            origMaxTokens: fit.originalMaxTokens,
            maxTokens: fit.maxTokens,
            maxContext: liveMaxContext,
          });
        }

        let currentBody = fit.body;
        let currentStep = fit.step;
        let triedMaxOnly = false;
        for (let attempt = 0; attempt < 7; attempt++) {
          if (isStopping() || sig.aborted) throw new Error('emergency_stop');
          const headers = { ...baseHeaders, 'X-Client-Request-Id': randomUUID() };
          const res = await nativeFetch(url, { ...options, headers, body: JSON.stringify(currentBody), signal: sig, redirect: 'error' });
          if (res.ok || res.status !== 400) return res;

          const errText = await res.text();
          const ctxErr = parseContextError(errText);
          if (!ctxErr || attempt === 6) return responseWithText(res, errText);

          if (Number.isFinite(ctxErr.contextTokens) && ctxErr.contextTokens > 0) {
            liveMaxContext = ctxErr.contextTokens;
          }
          const curMax = Number.isFinite(currentBody.max_tokens) ? currentBody.max_tokens : 768;
          if (!triedMaxOnly && Number.isFinite(ctxErr.maxAllowed) && ctxErr.maxAllowed >= 256 && ctxErr.maxAllowed < curMax) {
            triedMaxOnly = true;
            currentBody = { ...currentBody, max_tokens: ctxErr.maxAllowed };
            audit({
              type: 'context_fit_retry',
              runId: ui.runId,
              attempt: attempt + 1,
              strategy: 'fit_max_tokens',
              serverPrompt: ctxErr.promptTokens,
              serverMaxAllowed: ctxErr.maxAllowed,
              maxTokens: currentBody.max_tokens,
              maxContext: liveMaxContext,
            });
            continue;
          }
          if (currentStep >= 6) return responseWithText(res, errText);
          const nextStep = currentStep + 1;
          const nextFit = fitRequestPayload(currentBody, liveMaxContext, {
            minMaxTokens: 256,
            safetyMargin: 128,
            minStep: nextStep,
            oneStepOnly: true,
            serverMaxAllowed: ctxErr.maxAllowed,
          });
          currentBody = nextFit.body;
          currentStep = nextFit.step;
          audit({
            type: 'context_fit_retry',
            runId: ui.runId,
            attempt: attempt + 1,
            strategy: 'compact',
            step: currentStep,
            actions: nextFit.actions,
            serverPrompt: ctxErr.promptTokens,
            serverMaxAllowed: ctxErr.maxAllowed,
            estPrompt: nextFit.estimatedPromptTokens,
            maxTokens: nextFit.maxTokens,
            maxContext: liveMaxContext,
          });
        }
        throw new Error('context_fit_exhausted');
      } finally {
        activeFetches.delete(ctl);
      }
    }
    return nativeFetch(url, options);
  };

  function abortAllFetches(reason = 'emergency_stop') {
    const count = activeFetches.size;
    for (const ctl of [...activeFetches]) {
      try { ctl.abort(new Error(reason)); } catch {}
    }
    return count;
  }
  return { abortAllFetches, get context() { return liveMaxContext; } };
}
