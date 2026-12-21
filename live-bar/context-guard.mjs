// Context-window guard for OpenSkydive Live Bar (client-side pruning + --fit-max-tokens + HTTP 400 recovery).
// Protects against small local/remote context windows (e.g. Basalt 8192) where CJK accessibility trees,
// tool schemas, and dynamic vision screenshots exceed naive 3.5-chars/token estimates.
import { distillAx } from './ax-distiller.mjs';

const IMAGE_EST_TOKENS = 1600;
const MSG_OVERHEAD_TOKENS = 8;
const BASE_OVERHEAD_TOKENS = 48;

export function estimateTextTokens(text) {
  if (!text) return 0;
  let ascii = 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else nonAscii++;
  }
  return Math.ceil(ascii / 3.0 + nonAscii * 0.85);
}

export function estimateMessageTokens(msg) {
  if (!msg || typeof msg !== 'object') return 0;
  let total = MSG_OVERHEAD_TOKENS;
  if (typeof msg.content === 'string') {
    total += estimateTextTokens(msg.content);
  } else if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part?.type === 'text') total += estimateTextTokens(part.text ?? '');
      else if (part?.type === 'image_url') total += IMAGE_EST_TOKENS;
      else if (part) total += estimateTextTokens(JSON.stringify(part));
    }
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      total += 8 + estimateTextTokens(tc?.function?.name ?? '') + estimateTextTokens(tc?.function?.arguments ?? '');
    }
  }
  return total;
}

export function estimatePayloadTokens(body) {
  let total = BASE_OVERHEAD_TOKENS;
  for (const m of body?.messages ?? []) total += estimateMessageTokens(m);
  if (Array.isArray(body?.tools) && body.tools.length > 0) {
    total += estimateTextTokens(JSON.stringify(body.tools));
  }
  return total;
}

// Parse Basalt HTTP 400 context-window error:
// "request exceeds the context window: prompt (7318 tokens) + max tokens (1024) exceeds the context (8192); ... (at most 866 here)"
export function parseContextError(text) {
  const s = String(text ?? '');
  if (!/exceeds the context window|context.?length|too many tokens|maximum context/i.test(s)) {
    return null;
  }
  const promptM = /prompt\s*\((\d+)\s*tokens?\)/i.exec(s);
  const maxTokM = /max\s*tokens?\s*\((\d+)\)/i.exec(s);
  const ctxM = /exceeds the context\s*\((\d+)\)/i.exec(s);
  const allowM = /at most\s*(\d+)/i.exec(s);
  return {
    promptTokens: promptM ? Number(promptM[1]) : null,
    maxTokens: maxTokM ? Number(maxTokM[1]) : null,
    contextTokens: ctxM ? Number(ctxM[1]) : null,
    maxAllowed: allowM ? Number(allowM[1]) : null,
  };
}

function hasImage(msg) {
  return Array.isArray(msg?.content) && msg.content.some((p) => p?.type === 'image_url');
}

function stripImages(msg) {
  if (!hasImage(msg)) return msg;
  return { ...msg, content: '[screenshot dropped to fit context window]' };
}

function isAppStateTool(msg) {
  return msg?.role === 'tool' && typeof msg.content === 'string' && msg.content.includes('\n\nApp state now:\n');
}

function supersedeAppState(msg) {
  if (!isAppStateTool(msg)) return msg;
  const idx = msg.content.indexOf('\n\nApp state now:\n');
  return { ...msg, content: `${msg.content.slice(0, idx)}\n\n[app state superseded to fit context window]` };
}

function truncateAppState(msg, maxChars) {
  if (!isAppStateTool(msg)) return msg;
  const marker = '\n\nApp state now:\n';
  const idx = msg.content.indexOf(marker);
  const head = msg.content.slice(0, idx + marker.length);
  const body = msg.content.slice(idx + marker.length);
  if (body.length <= maxChars) return msg;
  const distilled = distillAx(body, { maxChars, alwaysClean: true });
  if (distilled.length <= maxChars) return { ...msg, content: `${head}${distilled}` };
  const dropped = distilled.length - maxChars;
  return { ...msg, content: `${head}${distilled.slice(0, maxChars)}\n... (truncated ${dropped} chars to fit context window)` };
}

function truncateLongTool(msg, maxChars) {
  if (msg?.role !== 'tool' || typeof msg.content !== 'string' || msg.content.length <= maxChars) return msg;
  if (isAppStateTool(msg)) return truncateAppState(msg, Math.max(400, maxChars - 200));
  return { ...msg, content: `${msg.content.slice(0, maxChars)}\n... (truncated)` };
}

// Group non-system messages into indivisible turns so tool_calls are never orphaned from their tool responses.
export function groupTurns(messages) {
  const groups = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i];
    if (m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const g = [m];
      i++;
      while (i < messages.length && messages[i]?.role === 'tool') {
        g.push(messages[i]);
        i++;
      }
      // Keep any trailing screenshot user message attached to the same tool turn.
      if (i < messages.length && messages[i]?.role === 'user' && hasImage(messages[i])) {
        g.push(messages[i]);
        i++;
      }
      groups.push(g);
    } else {
      groups.push([m]);
      i++;
    }
  }
  return groups;
}

function cloneBody(body) {
  return {
    ...body,
    messages: (body.messages ?? []).map((m) => (m && typeof m === 'object' ? { ...m } : m)),
  };
}

function applyStep(body, step, maxCtx = 8192) {
  const msgs = body.messages;
  const actions = [];

  if (step >= 1) {
    // Keep only the newest screenshot message (drop ALL screenshots only at emergency step 6).
    const imgIdxs = [];
    for (let i = 0; i < msgs.length; i++) if (hasImage(msgs[i])) imgIdxs.push(i);
    const keepImgs = step >= 6 ? 0 : 1;
    let dropped = 0;
    for (let k = 0; k < imgIdxs.length - keepImgs; k++) {
      msgs[imgIdxs[k]] = stripImages(msgs[imgIdxs[k]]);
      dropped++;
    }
    if (dropped > 0) actions.push(`dropped_images:${dropped}`);
  }

  if (step >= 2) {
    // Keep only the newest app-state tool message.
    const stateIdxs = [];
    for (let i = 0; i < msgs.length; i++) if (isAppStateTool(msgs[i])) stateIdxs.push(i);
    let superseded = 0;
    for (let k = 0; k < stateIdxs.length - 1; k++) {
      msgs[stateIdxs[k]] = supersedeAppState(msgs[stateIdxs[k]]);
      superseded++;
    }
    if (superseded > 0) actions.push(`superseded_states:${superseded}`);
  }

  if (step >= 3) {
    // Drop oldest non-system history groups (e.g. previous run turns) before blinding the latest screenshot.
    const sys = msgs.filter((m) => m?.role === 'system');
    const rest = msgs.filter((m) => m?.role !== 'system');
    const groups = groupTurns(rest);
    if (groups.length > 2) {
      let lastUserIdx = -1;
      for (let g = 0; g < groups.length; g++) {
        if (groups[g].length === 1 && groups[g][0]?.role === 'user' && !hasImage(groups[g][0])) lastUserIdx = g;
      }
      const keepIdx = new Set([groups.length - 1, groups.length - 2]);
      if (lastUserIdx >= 0) keepIdx.add(lastUserIdx);
      const kept = groups.filter((_, idx) => keepIdx.has(idx)).flat();
      const droppedMsgs = rest.length - kept.length;
      if (droppedMsgs > 0) {
        body.messages = [...sys, ...kept];
        actions.push(`dropped_msgs:${droppedMsgs}`);
      }
    }
  }

  if (step >= 4) {
    const cap = maxCtx >= 65536
      ? (step >= 6 ? 12000 : step >= 5 ? 18000 : 24000)
      : maxCtx >= 24576
        ? (step >= 6 ? 6000 : step >= 5 ? 9000 : 11500)
        : (step >= 6 ? 2000 : step >= 5 ? 2800 : 4800);
    let truncated = 0;
    for (let i = 0; i < body.messages.length; i++) {
      const next = truncateAppState(body.messages[i], cap);
      if (next !== body.messages[i]) { body.messages[i] = next; truncated++; }
    }
    if (truncated > 0) actions.push(`truncated_state_to:${cap}`);
  }

  if (step >= 5) {
    let trimmed = 0;
    for (let i = 0; i < body.messages.length; i++) {
      const next = truncateLongTool(body.messages[i], 1400);
      if (next !== body.messages[i]) { body.messages[i] = next; trimmed++; }
    }
    if (trimmed > 0) actions.push(`trimmed_tools:${trimmed}`);
  }

  return actions;
}

export function fitRequestPayload(rawBody, maxCtx, opts = {}) {
  const minMaxTokens = opts.minMaxTokens ?? 256;
  const safetyMargin = opts.safetyMargin ?? 128;
  const startStep = opts.minStep ?? 0;
  const origMaxTokens = Number.isFinite(rawBody?.max_tokens) ? rawBody.max_tokens : 768;
  const ceiling = Number.isFinite(opts.serverMaxAllowed) && opts.serverMaxAllowed >= minMaxTokens
    ? Math.min(origMaxTokens, opts.serverMaxAllowed)
    : origMaxTokens;

  let chosen = null;
  for (let step = startStep; step <= 6; step++) {
    const candidate = cloneBody(rawBody);
    const actions = applyStep(candidate, step, maxCtx);
    const est = estimatePayloadTokens(candidate);
    const room = maxCtx - est - safetyMargin;
    const fittedMax = Math.max(minMaxTokens, Math.min(ceiling, room));
    candidate.max_tokens = fittedMax;
    chosen = {
      body: candidate,
      step,
      actions,
      estimatedPromptTokens: est,
      maxTokens: fittedMax,
      fits: est + minMaxTokens + safetyMargin <= maxCtx,
    };
    if (est + ceiling + safetyMargin <= maxCtx && step >= startStep) break;
    if (step === startStep && startStep > 0 && opts.oneStepOnly) break;
  }

  const changed = chosen.step > 0 || chosen.maxTokens !== origMaxTokens;
  return { ...chosen, changed, originalMaxTokens: origMaxTokens };
}
