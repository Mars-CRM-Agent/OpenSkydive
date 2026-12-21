#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  estimateMessageTokens,
  estimatePayloadTokens,
  parseContextError,
  fitRequestPayload,
} from './context-guard.mjs';

// 1. Parse a sample context budget error
const errMsg = 'HTTP 400 {"error": {"type": "invalid_request_error", "message": "request exceeds the context window: prompt (7318 tokens) + max tokens (1024) exceeds the context (8192); requests are never truncated. Send a smaller max_tokens (at most 866 here), or start the server with --fit-max-tokens"}}';
assert.deepEqual(parseContextError(errMsg), {
  promptTokens: 7318,
  maxTokens: 1024,
  contextTokens: 8192,
  maxAllowed: 866,
});
assert.equal(parseContextError('HTTP 500 internal error'), null);

// 2. CJK tokens are conservatively weighted higher than ASCII
const asciiTok = estimateMessageTokens({ role: 'user', content: 'a'.repeat(100) });
const cjkTok = estimateMessageTokens({ role: 'user', content: '打'.repeat(100) });
assert.ok(cjkTok > asciiTok * 2, `expected cjkTok(${cjkTok}) > 2 * asciiTok(${asciiTok})`);

// 3. Normal small request is untouched
const small = {
  model: 'test-model',
  max_tokens: 768,
  messages: [
    { role: 'system', content: 'You are helpful.' },
    { role: 'user', content: '打开计算器' },
  ],
  tools: [],
};
const smallRes = fitRequestPayload(small, 8192);
assert.equal(smallRes.changed, false);
assert.equal(smallRes.step, 0);
assert.equal(smallRes.maxTokens, 768);

// 4. Chrome/Twitter-like multi-turn payload with 2 CJK AX trees + 2 screenshots gets compacted safely
const bigAx = '按钮 工具栏 标签页 Twitter 首页 探索 通知 私信 书签 主页\n'.repeat(250);
const big = {
  model: 'test-model',
  max_tokens: 1024,
  messages: [
    { role: 'system', content: 'SYS '.repeat(1000) },
    { role: 'user', content: '打开推特' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'open_app', arguments: '{"app":"Google Chrome"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: `ok: opened\n\nApp state now:\n${bigAx}` },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } }, { type: 'text', text: 'Screenshot' }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'wait_for', arguments: '{"app":"Google Chrome","question":"loaded"}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: `ok: vision yes\n\nApp state now:\n${bigAx}` },
    { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BBB' } }, { type: 'text', text: 'Screenshot' }] },
  ],
  tools: [{ type: 'function', function: { name: 'observe', description: 'x'.repeat(2000), parameters: {} } }],
};
const bigRes = fitRequestPayload(big, 8192);
assert.equal(bigRes.changed, true);
assert.ok(bigRes.step >= 2, `expected compaction step >= 2, got ${bigRes.step}`);
// Caller payload must not be mutated
assert.ok(big.messages[3].content.includes('App state now:'));
assert.ok(Array.isArray(big.messages[4].content));
// Newest screenshot stays alive whenever possible
const lastImg = bigRes.body.messages.at(-1);
assert.ok(Array.isArray(lastImg.content) && lastImg.content.some((p) => p.type === 'image_url'), 'expected newest screenshot to be preserved');
assert.ok(bigRes.estimatedPromptTokens + bigRes.maxTokens <= 8192, 'must fit within 8192');

// 5. Server-exact maxAllowed shrink keeps prompt intact when just slightly over
const fitOnly = fitRequestPayload(small, 8192, { serverMaxAllowed: 512, minStep: 0, oneStepOnly: true });
assert.equal(fitOnly.maxTokens, 512);
assert.equal(fitOnly.body.messages.length, 2);

// 6. Step 6 never splits tool_calls from tool responses
const manyTurns = {
  model: 'test-model',
  max_tokens: 768,
  messages: [
    { role: 'system', content: 'S' },
    { role: 'user', content: 'task' },
    ...Array.from({ length: 6 }, (_, i) => ([
      { role: 'assistant', content: '', tool_calls: [{ id: `t${i}`, type: 'function', function: { name: 'observe', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: `t${i}`, content: `ok\n\nApp state now:\n${'字'.repeat(800)}` },
    ])).flat(),
  ],
};
const step6 = fitRequestPayload(manyTurns, 8192, { minStep: 6, oneStepOnly: true });
const callIds = new Set(step6.body.messages.flatMap((m) => (m.tool_calls ?? []).map((tc) => tc.id)));
for (const m of step6.body.messages) {
  if (m.role === 'tool') assert.ok(callIds.has(m.tool_call_id), `orphaned tool message ${m.tool_call_id}`);
}
assert.ok(estimatePayloadTokens(step6.body) < estimatePayloadTokens(manyTurns));

// Also check that Chrome omnibox URL extraction helper exists via pure unit test? We test distill + context guard.
console.log('ALL CONTEXT GUARD TESTS PASSED');
