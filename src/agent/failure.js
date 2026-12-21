// Why the planner failed, as a code the apps word in their own language with the next step (CloudFallbackText on
// macOS and Windows). Founder 2026-12-21: tell the user exactly what went wrong; a cause that can be named ends the
// run with it and its next step, and only a cause that cannot be named may hand the task to the cloud model
// (fallback.js). The HTTP status decides first and the text only where the status cannot, so a wrong guess stays rare:
//   quota    the key's own quota or balance is used up (402, a 400/403/429 that names the quota or balance)
//   credits  the account's OpenSkydive credits are used up (hosted 402 credits_exhausted)
//   plan     the account has no OpenSkydive plan (hosted 402 plan_required)
//   key      the key is missing, invalid or not allowed (401, 403, "API key not valid")
//   model    the model name is not known there (404, "model not found")
//   busy     the service kept answering 429 (rate limited) after the retries
//   timeout  the service did not answer in time
//   local    the local model server is not running (a loopback address refused the connection)
//   network  no connection (the name did not resolve, the connection was refused or reset, a websocket did not open)
//   error    anything else: the cause cannot be named (5xx, a closed live session, an answer that makes no sense)

const QUOTA = /insufficient[_ ]?(?:quota|balance|funds|credit)|exceeded your current quota|quota (?:exceeded|exhausted|used up)|out of (?:quota|balance|credits?|funds|tokens)|余额不足|额度不足|额度已用|欠费|arrear|payment required|billing (?:hard )?limit|balance (?:is )?(?:not enough|insufficient)/i;
const KEY = /api[ _-]?key (?:is )?(?:not valid|invalid|expired)|(?:pass|provide|use) a valid api[ _-]?key|API_KEY_INVALID|invalid[_ -](?:x-)?(?:api[_ -]?key|key|token|auth)|incorrect (?:api )?key|no api key|unauthori[sz]ed|unauthenticated|permission[_ ]denied|鉴权失败|密钥无效/i;
const MODEL = /model\b[^.\n]{0,60}(?:not found|does not exist|not exist|is not supported|unknown)|no such model|model_not_found|unknown model/i;
const TIMEOUT = /timeout|timed out|ETIMEDOUT|no answer for/i;
const NETWORK = /unreachable|fetch failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|ENETUNREACH|socket hang up|UND_ERR_SOCKET|websocket failed/i;

/** The reason code of a planner failure (see the header). `names`: the provider's own names, left out of the match
 *  (a relay called "relay-quota-test" that refused the connection is a network failure, not a quota one).
 *  `local`: the provider is a model server on this machine, so a refused connection means it is not running. */
export function failureKind(e, names = [], { local = false } = {}) {
  let text = `${e?.message ?? e ?? ""}`;
  for (const n of names) if (n) text = text.split(n).join(" ");
  const http = e?.status ?? (Number(/HTTP (\d{3})/.exec(text)?.[1]) || null);
  if (/credits_exhausted/.test(text)) return "credits";
  if (/plan_required/.test(text)) return "plan";
  if (http === 402) return "quota";
  if ([400, 403, 429].includes(http) && QUOTA.test(text)) return "quota";
  if (http === 401 || http === 403) return "key";
  if ((http === 400 || !http) && KEY.test(text)) return "key";
  if (http === 404 || ((http === 400 || !http) && MODEL.test(text))) return "model";
  if (http === 429) return "busy";
  if (http) return "error";
  if (TIMEOUT.test(text)) return "timeout";
  if (/ECONNREFUSED/.test(text)) return local ? "local" : "network";
  if (NETWORK.test(text)) return "network";
  if (QUOTA.test(text)) return "quota";
  return "error";
}

/** A 429 that says the quota or balance is gone, not "slow down": retrying it only delays telling the user. */
export const quotaGone = (status, body) => (status === 402 || status === 429) && /insufficient|balance|billing|exceeded your current quota|quota exceeded|arrear|余额|欠费/i.test(String(body ?? ""));
