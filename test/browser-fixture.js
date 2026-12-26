// Run manually against a disposable Chromium endpoint. Only the pages created below are touched.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { openBackground, openPage } from "../src/web-core/web-cdp.js";
import { CdpSocket, httpJson } from "../src/web-core/cdp-ws.js";
import { checkSecureTyping } from "../src/secrets/field.js";

const endpoint = process.env.WEB_TEST_ENDPOINT;
assert.ok(endpoint);
const version = await httpJson(endpoint + "/json/version");
const control = new CdpSocket(version.webSocketDebuggerUrl);
await control.connect();
const opts = { endpoint, json: (url) => {
  if (url.endsWith("/json/list")) throw new Error("Use a flattened browser session");
  return httpJson(url);
} };
const results = [];
const start = performance.now();
async function run(name, html, check) {
  const before = performance.now();
  let page, targetId, error;
  try {
    const url = "data:text/html;base64," + Buffer.from("<!doctype html><title>" + name + "</title>" + html).toString("base64");
    assert.equal((await openBackground(name, url, opts))?.title, name);
    page = await openPage(name, opts);
    assert.equal(await page.call("() => document.title"), name);
    targetId = (await page.send("Target.getTargetInfo")).targetInfo.targetId;
    for (let n = 0; n < 40 && !(await page.call("() => document.readyState === 'complete'")); n++) await delay(25);
    await check(page, targetId);
  } catch (e) { error = e.message.slice(0, 150); }
  finally {
    page?.close();
    if (targetId) await control.send("Target.closeTarget", { targetId }).catch(() => {});
  }
  results.push({ name, ms: Math.round(performance.now() - before), error });
}
const hit = async (page, label) => {
  const result = await page.clickText(label);
  assert.ok(result, "No match");
  assert.equal(await page.call("() => document.title"), "ok");
  return result;
};
const button = '<button onclick="top.document.title=\'ok\'">Choose</button>';
const frame = '<iframe style="margin:17px;border:5px solid"></iframe>';
const setup = (body) => `<script>
  let root = document.body.attachShadow({mode:"open"});
  root.innerHTML = ${JSON.stringify(body)};
</script>`;
const nested = (body) => frame + `<script>
  const outer = document.querySelector("iframe").contentDocument;
  outer.body.innerHTML = ${JSON.stringify(frame)};
  outer.querySelector("iframe").contentDocument.body.innerHTML = ${JSON.stringify(body)};
</script>`;
const clickAndInspect = async (page) => {
  const wasHidden = await page.call("() => document.hidden");
  const r = await hit(page, "Choose");
  const el = await page.elementAt(r.x, r.y);
  assert.equal(el.tag, "button");
  assert.deepEqual(el.rect, r.rect);
  const png = await page.markedShot([{ n: 1, rect: el.rect }]);
  assert.equal(png.readUInt32BE(), 0x89504e47);
  assert.ok(await page.call(async data => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width; canvas.height = img.height;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    const pixels = context.getImageData(0, 0, img.width, img.height).data;
    let red = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 225 && pixels[i + 1] < 90 && pixels[i + 2] < 90) red++;
    }
    return red > 30;
  }, png.toString("base64")), "Missing annotation pixels");
  assert.equal(await page.call("() => document.hidden"), wasHidden);
  assert.equal(await page.call("() => !!document.getElementById('__osd_marks')"), false);
};
try {
  await run("scroll", '<style>html{scroll-behavior:smooth}</style><div style="height:3500px"></div>' + button +
    '<script>addEventListener("scroll",()=>document.querySelector("button").style.marginLeft="100px",{once:true})</script>',
    async p => {
      console.log(JSON.stringify({ hidden: await p.call("() => document.hidden") }));
      await hit(p, "Choose");
    });
  await run("modal", '<button>Choose</button><dialog id="first"><button>Choose</button></dialog><dialog id="last">' +
    button + '</dialog><div hidden aria-modal="true"><button>Choose</button></div><script>first.showModal();last.showModal()</script>',
    p => hit(p, "Choose"));
  await run("stale-modal", '<div aria-modal="true" style="opacity:0"><button>Choose</button></div>' + button, p => hit(p, "Choose"));
  await run("aria-stack", '<button>Choose</button><div role="dialog" aria-modal="true" style="position:fixed;top:100px;z-index:4">' + button +
    '</div><div aria-modal="true" role="dialog" style="position:fixed;top:200px;z-index:2"><button>Choose</button></div>',
    p => hit(p, "Choose"));
  await run("modal-miss", button + '<dialog id="dlg"><button>Cancel</button></dialog><script>dlg.showModal()</script>', async p => {
    await assert.rejects(p.clickText("Choose"), /modal/);
    assert.equal(await p.call("() => document.title"), "modal-miss");
  });
  await run("banner", button + '<div role="dialog" aria-modal="true"><button>Cancel</button></div>', p => hit(p, "Choose"));
  const mark = 'document.title=\'ok\'';
  const overlay = '<style>.layer{position:absolute;top:20px;left:20px;width:140px;height:36px}</style>';
  await run("floating", overlay + '<input class="layer" id="box" placeholder="Choose" onfocus="' + mark +
    '"><label class="layer" for="box">Caption</label>', p => hit(p, "Choose"));
  for (const [name, receiver] of [
    ["upload", '<input type="file" style="opacity:0"'],
    ["card", '<a href="#detail"'],
  ]) {
    await run(name, overlay + '<button class="layer" id="title">Choose</button>' + receiver +
      ' class="layer" aria-labelledby="title" onclick="event.preventDefault();' + mark + '"></' +
      (name === "card" ? "a" : "input") + '>', p => hit(p, "Choose"));
  }
  for (const [name, html] of [
    ["plain", button], ["link", '<a href="#next" onclick="' + mark + '">Choose</a>'],
    ["text", '<input placeholder="Choose" onfocus="' + mark + '">'],
    ["select", '<select aria-label="Choose" onmousedown="event.preventDefault();' + mark + '"><option>A</option></select>'],
  ]) await run(name, html, p => hit(p, "Choose"));
  for (const name of ["countdown", "pulse"]) {
    await run(name, button, async p => {
      const call = p.call.bind(p);
      let n = 0;
      // Step the page between samples even when background timers are suspended.
      p.call = async (fn, ...args) => {
        if (args[0] === "Choose") {
          await call((mode, i) => {
            const el = document.querySelector("button");
            if (mode === "pulse") el.style.transform = "translateX(" + (i % 2 ? 0.6 : -0.6) + "px)";
            else el.textContent = "Choose (" + (i ? 58 : 59) + ")";
          }, name, n++);
        }
        return call(fn, ...args);
      };
      await hit(p, "Choose");
    });
  }
  await run("unrelated", overlay + '<button class="layer">Choose</button><button class="layer" onclick="' +
    mark + '">Other</button>', async p => {
    await assert.rejects(p.clickText("Choose"), /obscured/);
    assert.equal(await p.call("() => document.title"), "unrelated");
  });
  await run("shadow", "<body>" + setup(button), clickAndInspect);
  await run("nested", nested(button), clickAndInspect);
  for (const attr of ["disabled", 'aria-disabled="true"']) {
    await run(attr.split("=")[0], '<button ' + attr + '>Save</button><button>Save draft</button>' +
      '<script>window.count=0;document.addEventListener("click",()=>window.count++)</script>', async p => {
      await assert.rejects(p.clickText("Save"), /disabled/i);
      assert.equal(await p.call("() => window.count"), 0);
    });
  }
  for (const type of ["radio", "checkbox"]) {
    await run(type, '<input id="item" aria-label="Toggle" type="' + type + '" hidden><label for="item">Different caption</label>', async p => {
      await p.clickText("Toggle");
      assert.equal(await p.call("() => item.checked"), true);
    });
  }
  await run("fraction", '<button style="position:absolute;left:10.25px;top:11.25px;width:41px;height:31px">Mini</button>', async p => {
    const sent = [], send = p.send.bind(p);
    p.send = (m, params, t) => { if (m === "Input.dispatchMouseEvent") sent.push(params.x); return send(m, params, t); };
    const r = await p.clickText("Mini");
    assert.ok(!Number.isInteger(r.x));
    assert.deepEqual(sent, [r.x, r.x, r.x]);
  });
  for (const [name, wrap] of [["shadow", s => "<body>" + setup(s)], ["frame", nested]]) {
    await run(name + "-focus", wrap('<input type="password"><input type="text">'), async p => {
      const root = name === "shadow" ? "document.body.shadowRoot" :
        'document.querySelector("iframe").contentDocument.querySelector("iframe").contentDocument';
      const guard = () => checkSecureTyping({}, "Google Chrome", { open: async () => ({ call: p.call.bind(p), close() {} }) });
      await p.call("() => " + root + ".querySelector('input').focus()");
      await assert.rejects(guard(), /password field/);
      await p.call("() => " + root + ".querySelectorAll('input')[1].focus()");
      await guard();
    });
  }
  await run("mixed-focus", nested('<div id="host"></div>'), async p => {
    await p.call(() => {
      const frame = document.querySelector("iframe").contentDocument.querySelector("iframe");
      const root = frame.contentDocument.querySelector("#host").attachShadow({ mode: "open" });
      root.innerHTML = '<input autocomplete="current-password">';
      root.querySelector("input").focus();
    });
    const open = async () => ({ call: p.call.bind(p), close() {} });
    await assert.rejects(checkSecureTyping({}, "Google Chrome", { open }), /password field/);
  });
  for (const action of ["close", "crash"]) {
    await run(action, button, async (page, targetId) => {
      const ws = page.ws, drain = ws.drain.bind(ws);
      let notified;
      ws.drain = () => {
        const before = performance.now();
        drain();
        if (ws.ended?.has(page.sessionId)) notified ??= before;
      };
      const waiting = page.send("Runtime.evaluate", { expression: "new Promise(()=>{})", awaitPromise: true }, 8000)
        .then(() => "unexpected reply", e => ({ message: e.message, rejected: performance.now() }));
      await page.send("Runtime.evaluate", { expression: "1" });
      const now = performance.now();
      if (action === "close") await control.send("Target.closeTarget", { targetId });
      else void page.send("Page.crash", {}, 3000).catch(() => {});
      const { message, rejected } = await waiting;
      // Measure browser notification latency separately from the response to that event.
      console.log(JSON.stringify({ action, elapsedMs: rejected - now, dispatchMs: notified && rejected - notified }));
      assert.match(message, /closed|crashed|detached/i);
      assert.ok(notified != null && rejected - notified < 100);
    });
  }
  if (process.env.WEB_TEST_ROUTE === "1") {
    await run("edge", button, async (page) => {
      const { Runtime } = await import("../src/tools.js");
      const runtime = new Runtime(undefined, { desk: "front" });
      const x = runtime.executor;
      x.elementCentre = () => { throw new Error("unexpected native fallback"); };
      try {
        const click = await runtime.run(() => x.clickText("Microsoft Edge", "Choose"));
        assert.match(click, /ok \(web element/);
        assert.equal(await page.call("() => document.title"), "ok");
      } finally { await x.reset(); await x.close(); }
    });
  }
} finally {
  control.close();
  const passed = results.filter(r => !r.error).length;
  console.log(JSON.stringify({ browser: version.Browser, passed, total: results.length, ms: Math.round(performance.now() - start), results }));
  if (passed !== results.length) process.exitCode = 1;
}
