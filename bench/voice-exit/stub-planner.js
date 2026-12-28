// A planner that never finishes, for the manual-exit benches on a machine with no signed-in account (the ROG): an
// OpenAI-compatible server whose every chat answer streams a dot every 400 ms for HOLD_S seconds and then says it
// is done. A task on it stays "thinking" long enough to press Stop at any point, and nothing it says can drive an
// app. It only stands in for the model: the stop paths under test (the bar, RunBadge, hotkeys, tray, voice key, the
// service's abort) are the real ones.
//   node bench/voice-exit/stub-planner.js [port] [hold seconds]   (default 18943, 60)
import { createServer } from "node:http";

const PORT = Number(process.argv[2] || 18943);
const HOLD_S = Number(process.argv[3] || 60);
const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", model: "stub",
  choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

createServer((req, res) => {
  if (req.method === "GET") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: [{ id: "stub" }] })); }
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    let stream = true;
    try { stream = JSON.parse(body).stream !== false; } catch {}
    const started = Date.now();
    console.error(`${new Date().toISOString()} ${req.url} stream=${stream}`);
    const end = () => {
      if (stream) { res.write(chunk({ content: " Done." }, "stop")); res.end("data: [DONE]\n\n"); return; }
      res.end(JSON.stringify({ id: "stub", object: "chat.completion", model: "stub",
        choices: [{ index: 0, message: { role: "assistant", content: "Done." }, finish_reason: "stop" }] }));
    };
    if (stream) { res.writeHead(200, { "content-type": "text/event-stream" }); res.write(chunk({ role: "assistant", content: "" })); }
    else res.writeHead(200, { "content-type": "application/json" });
    const timer = setInterval(() => {
      if (Date.now() - started >= HOLD_S * 1000) { clearInterval(timer); return end(); }
      if (stream) res.write(chunk({ content: "." }));
    }, 400);
    res.on("close", () => clearInterval(timer)); // a Stop aborts the request
  });
}).listen(PORT, "127.0.0.1", () => console.error(`stub planner on 127.0.0.1:${PORT}, ${HOLD_S} s per answer`));
