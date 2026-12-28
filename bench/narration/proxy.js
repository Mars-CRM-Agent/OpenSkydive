// A logging pass-through between the app and the test's service (app-run.js): the app talks to `port`, every request
// goes on to `target`. Agent calls are written with their bodies and answers (the take's words, its verdict and time,
// what the app did: POST /agent starts a run, /agent/steer steers or continues one); every other request, the SSE
// stream and the /voice/stream WebSocket pass through untouched.
import http from "node:http";
import net from "node:net";

const LOGGED = new Set(["/agent", "/agent/intent", "/agent/steer", "/agent/stop"]);

export function startProxy({ port, target, onCall }) {
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0], logged = req.method === "POST" && LOGGED.has(path);
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks), t0 = Date.now();
      const up = http.request({ host: "127.0.0.1", port: target, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        if (!logged) return r.pipe(res);
        const back = [];
        r.on("data", (c) => { back.push(c); res.write(c); });
        r.on("end", () => {
          res.end();
          const parse = (b) => { try { return JSON.parse(b.toString() || "null"); } catch { return null; } };
          onCall({ at: t0, ms: Date.now() - t0, path, req: parse(body), res: parse(Buffer.concat(back)), status: r.statusCode });
        });
      });
      up.on("error", () => { try { res.writeHead(502); res.end(); } catch { /* closed */ } });
      up.end(body);
    });
  });
  server.on("upgrade", (req, socket, head) => { // /voice/stream: raw bytes both ways
    const up = net.connect(target, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head?.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on("error", () => socket.destroy()); socket.on("error", () => up.destroy());
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
