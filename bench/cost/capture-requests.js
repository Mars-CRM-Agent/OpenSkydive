// Bench only, loaded into the service with `node --import ./bench/cost/capture-requests.js`: keeps the body of
// every model request the service sends, one JSON file each in OSD_CAPTURE_DIR (name: send time in ms, then a
// counter), so the two sides of a switch comparison can be shown to send the same requests
// (bench/cost/same-requests.js). Only the body is written, never the headers that carry the key.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.OSD_CAPTURE_DIR;
if (dir) {
  mkdirSync(dir, { recursive: true });
  const send = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (url, init) => {
    const u = String(url?.url ?? url);
    if (init?.method === "POST" && /\/(chat\/completions|messages)(\?|$)/.test(u) && typeof init.body === "string") {
      try { writeFileSync(join(dir, `${Date.now()}-${String(++n).padStart(5, "0")}.json`), init.body); } catch {}
    }
    return send(url, init);
  };
}
