import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { acceptWebSocket, connectWebSocket } from "../src/voice/ws.js";

test("what a server says right after the handshake arrives, also when it hangs up at once", async () => {
  const s = createServer();
  let byFrame = true;
  s.on("upgrade", (req, socket) => {
    socket.cork();
    const ws = acceptWebSocket(req, socket);
    ws.send("first");
    ws.send("last");
    if (byFrame) ws.close(); else socket.end();
    socket.uncork();
    // Hold the process until the handshake, both messages and the FIN wait in the client's socket together, as they
    // do on a busy host: the client then reads them and the end of the stream in one turn of its event loop.
    const until = Date.now() + 50;
    setImmediate(() => { while (Date.now() < until); });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  try {
    for (byFrame of [true, false]) {
      const got = [];
      const ws = await connectWebSocket(`ws://127.0.0.1:${s.address().port}/`);
      await new Promise((r) => { ws.on("message", (m) => got.push(m)); ws.on("close", r); });
      assert.deepEqual(got, ["first", "last"], byFrame ? "close frame and FIN" : "FIN only");
    }
  } finally { s.closeAllConnections(); s.close(); }
});
