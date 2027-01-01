// A steer aborts the turn and closes its Live session, and the next turn opens a new one at once. The old socket's
// close only completes when the server answers it, which can be after the new session is set up (Windows, 2026-12-29:
// the answer came about 1.2 s after the steer, the new session was ready after 0.7 s). That late close, and any late
// message of the old session, belong to the old socket: they must not end or feed the new turn ("session closed (1005)").
import { test } from "node:test";
import assert from "node:assert/strict";
import { RealtimeBrain } from "../src/agent/realtime.js";

// A WebSocket stand-in: setup is answered at once; a user turn is answered after `answerMs`; close() completes
// (onclose with 1005, as a close frame without a status code) after `closeMs`, and a late word of it arrives first.
function fakeSockets({ answerMs = 40, closeMs = 25 } = {}) {
  const sockets = [];
  class FakeWS {
    constructor() { this.readyState = 0; sockets.push(this); setImmediate(() => { this.readyState = 1; this.onopen?.(); }); }
    emit(v) { this.onmessage?.({ data: JSON.stringify(v) }); }
    send(m) {
      const v = JSON.parse(m);
      if (v.setup) return setImmediate(() => this.emit({ setupComplete: {} }));
      if (v.clientContent) this.answer = setTimeout(() => this.emit({ serverContent: { outputTranscription: { text: `answer ${sockets.indexOf(this) + 1}` }, turnComplete: true } }), answerMs);
    }
    close() {
      clearTimeout(this.answer);
      setTimeout(() => this.emit({ serverContent: { outputTranscription: { text: "late words of the old answer" } } }), closeMs - 5);
      setTimeout(() => { this.readyState = 3; this.onclose?.({ code: 1005, reason: "" }); }, closeMs);
    }
  }
  return { FakeWS, sockets };
}

async function withSockets(opts, run) {
  const saved = globalThis.WebSocket, fake = fakeSockets(opts);
  globalThis.WebSocket = fake.FakeWS;
  try { return await run(fake); } finally { globalThis.WebSocket = saved; }
}

const brain = () => new RealtimeBrain({ name: "rt", model: "m", video: false, idleMs: 2000 });

test("the old session's late close after a steer does not end the new turn", () => withSockets({}, async ({ sockets }) => {
  const b = brain(), ctl = new AbortController();
  const messages = [{ role: "user", content: "介绍一下计算器" }];
  const first = b.turn({ messages, tools: [], signal: ctl.signal });
  setTimeout(() => ctl.abort(new Error("steered")), 10);
  await assert.rejects(first, /steered/);
  messages.push({ role: "user", content: "好了，换个事，算一下 6 乘以 7" });
  const r = await b.turn({ messages, tools: [] }); // set up before the old socket's close completes
  assert.equal(sockets.length, 2);
  assert.equal(r.text, "answer 2");
  assert.equal(b.ws, sockets[1], "the new session stays open");
}));

test("the new session's own close still ends its turn", () => withSockets({ answerMs: 1000 }, async ({ sockets }) => {
  const b = brain();
  const turn = b.turn({ messages: [{ role: "user", content: "go" }], tools: [] });
  const closes = (async () => {
    while (!sockets[0]?.answer) await new Promise((ok) => setImmediate(ok)); // the turn is under way, however busy the computer is
    sockets[0].onclose({ code: 1011, reason: "internal" });
  })();
  await assert.rejects(turn, /rt: session closed \(1011 internal\)/);
  await closes;
  assert.equal(b.ws, null);
}));
