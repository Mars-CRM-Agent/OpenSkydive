// Whether a delegated run (delegate.js: an MCP agent such as Antigravity on Windows or Claude Code decides) really
// finished. Founder 2026-12-21: a task that was not done never shows as done; it is refunded and says why.
// The agent's reply alone is not proof, so the run ends unfinished when:
//   - the reply says so: reply(done: false), or text starting "NOT DONE:" / "未完成：" (verify.js notDoneClaim), or
//     an honest failure sentence ("无法删除…", "Could not open…") that forgot the prefix
//   - an act on a high-risk app was refused (executor/highrisk.js) and nothing else did the job: a browser refusal
//     counts as done only once open_app opened a page in a browser (url or search, PR #69), since that needs no input
import { knownHighRisk, highRiskText } from "../executor/highrisk.js";
import { notDone, notDoneClaim } from "./verify.js";

// A reply that opens with a failure: the model meant "not done" without the prefix.
const FAILED = /^\s*\**\s*(?:抱歉[，,]?\s*)?(?:无法|未能|没能|没有能|不能|做不到|失败|Unable to|Could not|Couldn't|Cannot|Can't|I (?:could not|couldn't|was unable|am unable|cannot|can't))/i;

const textOf = (result) => result?.content?.find((c) => c.type === "text")?.text ?? "";

export class DelegateOutcome {
  constructor() { this.refused = null; this.webOpened = false; }

  // One answered tool call of the run.
  note(name, args = {}, result) {
    const said = textOf(result);
    if (name === "open_app" && !result?.isError && (args.url || args.search) && !said.startsWith("error")) this.webOpened = true;
    if ((name === "act" || name === "act_together") && /\bhigh-risk: /.test(said)) {
      const apps = name === "act" ? [args.app] : (Array.isArray(args.plans) ? args.plans.map((p) => p?.app) : []);
      const hit = apps.map((a) => knownHighRisk(a)).find(Boolean) ?? { kind: "sensitive", name: String(apps[0] ?? said.match(/high-risk: (.+?) is /)?.[1] ?? "app") };
      this.refused ??= hit;
    }
  }

  // {ok, text, why} for the agent's reply `answer` (done: the reply's own flag, undefined from an older agent).
  verdict(answer, done, said = []) {
    const text = String(answer ?? "").trim();
    const own = notDoneClaim(text, said);
    if (own) return { ok: false, text: own, why: "said not done" };
    if (done === false || done === "false") return { ok: false, text: notDone(text || "—", said), why: "said not done" };
    if (FAILED.test(text)) return { ok: false, text: notDone(text, said), why: "said it failed" };
    const r = this.refused;
    if (r && !(r.kind === "browser" && this.webOpened)) return { ok: false, text: notDone(highRiskText(r, said), said), why: "high-risk app" };
    return { ok: true, text: text || "Done.", why: null };
  }
}
