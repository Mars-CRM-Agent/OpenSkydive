import { resolveApiKey } from '../src/config.js';
import { CONVENTIONS } from '../src/vision/grounding.js';

export function readModel(input) {
  const { baseUrl, model, convention, contextTokens, agentMaxTokens, timeoutMs, extraBody } = input;
  const url = new URL(baseUrl);
  const local = ['127.0.0.1','[::1]','localhost'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Use HTTPS or loopback HTTP without credentials or query parameters');
  }
  if (typeof model !== 'string' || !model.trim() || !CONVENTIONS.includes(convention) ||
      !Number.isSafeInteger(contextTokens) || contextTokens < 4096 ||
      !Number.isSafeInteger(agentMaxTokens) || agentMaxTokens <= 0 || agentMaxTokens >= contextTokens ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000) {
    throw new Error('Check model name, coordinates, token limits and timeout in config.json');
  }
  return { name:'LiveBar', apiKeyEnv:'OPENSKYDIVE_KEY_LIVEBAR',
    baseUrl:url.href.replace(/\/+$/, ''), model, convention, contextTokens,
    agentMaxTokens, timeoutMs, extraBody };
}

export async function checkModel(provider) {
  const key = resolveApiKey(provider);
  const r = await fetch(provider.baseUrl + '/models', {
    headers: key ? { authorization: 'Bearer ' + key } : {},
    signal: AbortSignal.timeout(5000), redirect:'error',
  });
  if (!r.ok) throw new Error('Model list HTTP ' + r.status);
  const {data} = await r.json();
  if (!Array.isArray(data) || !data.some(m => m.id === provider.model)) {
    throw new Error('Model ID missing from /models');
  }
}
