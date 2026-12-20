// Vision: grounding (where is X?) and checks (is Y true?) on one frame, through a Provider.
import { Provider } from "./provider.js";
import { fallbacksOf, switchesOn, unanswered } from "../relay/chain.js";
import {
  imageSize, locatePrompt, locateManyPrompt, LOCATE_SYSTEM, parsePair, parsePairs, toPixels, parseYes,
} from "./grounding.js";

// How several targets on one frame are grounded: "batch" asks once for every point (one
// prefill of the image), "parallel" sends one request per target at once, "sequential" one
// after another. oMLX serializes parallel requests, so there "parallel" is the slowest.
export const MULTI_MODES = ["batch", "parallel", "sequential"];

// A network error: the model server is not there, not a wrong answer.
const UNREACHABLE = /fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET/;
// A relay's refusal or server error ("<name>: HTTP 503 ..."), which its fallbacks may not share.
const REFUSED = (e) => { const s = Number(/: HTTP (\d{3})/.exec(String(e?.message ?? ""))?.[1]); return s > 0 && switchesOn(s); };

export class Vision {
  // fallback (optional): () => a provider config to use when this one's server is unreachable, or
  // null. The service passes the signed-in account's hosted model (http.js), so a computer with no
  // local vision model still grounds clicks (docs/account.md, "No model setup").
  constructor(providerCfg, { fallback = null } = {}) {
    this.provider = new Provider(providerCfg);
    this.fallback = fallback;
    this.cfg = providerCfg;
    this.chain = new Map(); // fallback provider name -> Provider (its own URL, key, format and convention)
    this.spare = null; // {key, provider}: the fallback Provider, kept while its config is unchanged
    this.multi = providerCfg.multiTarget ?? "batch";
    if (!MULTI_MODES.includes(this.multi)) throw new Error(`multiTarget must be one of ${MULTI_MODES.join(", ")}`);
  }

  frame(buf) {
    const size = imageSize(buf);
    if (!size) throw new Error("frame is neither PNG nor JPEG");
    return { bytes: buf, mime: size.mime, size };
  }

  // Centre of the described element in frame pixels, or point null. Streaming providers stop
  // as soon as a labelled coordinate pair is complete.
  // Run fn(provider) on the configured provider; when its server is unreachable and a fallback is
  // offered, run it again on the fallback.
  // Before that, the provider's own fallbacks (relay failover, src/relay/chain.js) in their order.
  async via(fn) {
    try { return await fn(this.provider); } catch (first) {
      let e = first;
      for (const c of fallbacksOf(this.cfg)) {
        if (!(UNREACHABLE.test(String(e?.message ?? e)) || unanswered(e) || REFUSED(e))) break;
        if (!this.chain.has(c.name)) this.chain.set(c.name, new Provider(c));
        try { return await fn(this.chain.get(c.name)); } catch (next) { e = next; }
      }
      e = first;
      const cfg = UNREACHABLE.test(String(e?.message ?? e)) ? this.fallback?.() : null;
      if (!cfg) throw e;
      const key = `${cfg.baseUrl}|${cfg.model}|${cfg.apiKey ?? ""}`;
      if (this.spare?.key !== key) this.spare = { key, provider: new Provider(cfg) };
      return fn(this.spare.provider);
    }
  }

  locate(buf, description) {
    const image = this.frame(buf);
    return this.via((p) => this.locateOn(p, image, description));
  }

  async locateOn(p, image, description) {
    const conv = p.convention;
    const r = await p.ask(image, locatePrompt(description, conv, image.size), {
      system: LOCATE_SYSTEM,
      done: (text) => parsePair(text, false) !== null,
    });
    const point = toPixels(parsePair(r.text, true), conv, image.size);
    return { point, raw: r.text, ms: r.ms, firstTokenMs: r.firstTokenMs, aborted: r.aborted, size: image.size };
  }

  // Every target in one model call; generation stops once all pairs are in. Returns one result
  // per description, or null when the model did not return exactly one pair per target.
  locateBatch(buf, descriptions) {
    const image = this.frame(buf);
    return this.via((p) => this.locateBatchOn(p, image, descriptions));
  }

  async locateBatchOn(p, image, descriptions) {
    const conv = p.convention;
    const n = descriptions.length;
    const r = await p.ask(image, locateManyPrompt(descriptions, conv, image.size), {
      system: LOCATE_SYSTEM,
      done: (text) => parsePairs(text).length >= n,
      maxTokens: Math.max(p.maxTokens, 24 * n + 32),
    });
    const pairs = parsePairs(r.text);
    if (pairs.length < n) return null;
    return pairs.slice(0, n).map((p) => ({
      point: toPixels(p, conv, image.size), raw: r.text, ms: r.ms, firstTokenMs: r.firstTokenMs, aborted: r.aborted, size: image.size, batch: n,
    }));
  }

  // Several targets on the same frame, by the configured mode; batch falls back to sequential
  // when the answer does not hold one point per target.
  async locateMany(buf, descriptions, mode = this.multi) {
    if (mode === "batch") {
      const r = await this.locateBatch(buf, descriptions);
      if (r && r.every((x) => x.point)) return r;
      mode = "sequential";
    }
    if (mode === "parallel") return Promise.all(descriptions.map((d) => this.locate(buf, d)));
    const out = [];
    for (const d of descriptions) out.push(await this.locate(buf, d));
    return out;
  }

  async check(buf, question) {
    const image = this.frame(buf);
    const r = await this.via((p) => p.ask(image, `${question}\nAnswer only "yes" or "no".`, {
      done: (text) => /\b(yes|no)\b|是|否/i.test(text),
    }));
    return { yes: parseYes(r.text), raw: r.text, ms: r.ms };
  }
}
