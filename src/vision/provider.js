// Vision provider over the OpenAI-compatible Chat Completions API, which local servers (oMLX,
// Ollama, LM Studio, llama.cpp, vLLM, SGLang) and hosted open-model gateways all speak, or over an
// Anthropic Messages relay (format "anthropic", converted by src/relay/transport.js).
// With `stream: true` the answer arrives as SSE deltas and `done(text)` may stop generation
// early: a grounding answer is usable the moment its coordinate pair closes, so the rest of a
// verbose reply never has to be decoded.

import { resolveApiKey } from "../config.js";
import { TokenMeter } from "./meter.js";
import { postChat } from "../relay/transport.js";

export class Provider {
  constructor(cfg) {
    this.name = cfg.name;
    this.baseUrl = cfg.baseUrl.replace(/\/+$/, "");
    this.model = cfg.model;
    this.format = cfg.format;
    this.apiKey = resolveApiKey(cfg);
    this.convention = cfg.convention ?? "norm1000";
    this.stream = cfg.stream ?? true;
    this.extraBody = cfg.extraBody ?? {};
    this.maxTokens = cfg.maxTokens ?? 256;
    this.timeoutMs = cfg.timeoutMs ?? 60000;
    this.meter = new TokenMeter();
  }

  body(image, prompt, system, maxTokens = this.maxTokens) {
    const messages = [];
    if (system) messages.push({ role: "system", content: system });
    const url = `data:${image.mime};base64,${image.bytes.toString("base64")}`;
    messages.push({ role: "user", content: [{ type: "image_url", image_url: { url } }, { type: "text", text: prompt }] });
    return { model: this.model, messages, max_tokens: maxTokens, stream: this.stream, ...this.extraBody };
  }

  // Ask one question about one image. Returns { text, ms, firstTokenMs, aborted }.
  async ask(image, prompt, { system, done, maxTokens } = {}) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`timeout after ${this.timeoutMs} ms`)), this.timeoutMs);
    try {
      const res = await postChat(this, this.body(image, prompt, system, maxTokens), { key: this.apiKey, signal: ctl.signal });
      this.meter.headers(res.headers);
      if (!res.ok) throw new Error(`${this.name}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
      if (!this.stream) {
        const v = await res.json();
        this.meter.usage(v.usage);
        return { text: String(v.choices?.[0]?.message?.content ?? ""), ms: Date.now() - t0, firstTokenMs: null, aborted: false };
      }
      return await this.readStream(res, ctl, t0, done);
    } finally {
      clearTimeout(timer);
    }
  }

  async readStream(res, ctl, t0, done) {
    const decoder = new TextDecoder();
    let buf = "";
    let text = "";
    let firstTokenMs = null;
    try {
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return { text, ms: Date.now() - t0, firstTokenMs, aborted: false };
          const msg = JSON.parse(data);
          this.meter.usage(msg.usage);
          const delta = msg.choices?.[0]?.delta?.content;
          if (!delta) continue;
          firstTokenMs ??= Date.now() - t0;
          text += delta;
          if (done?.(text)) {
            ctl.abort(new Error("early stop"));
            return { text, ms: Date.now() - t0, firstTokenMs, aborted: true };
          }
        }
      }
    } catch (e) {
      if (ctl.signal.aborted && ctl.signal.reason?.message === "early stop") {
        return { text, ms: Date.now() - t0, firstTokenMs, aborted: true };
      }
      throw e;
    }
    return { text, ms: Date.now() - t0, firstTokenMs, aborted: false };
  }
}
