import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PROVIDER } from "../src/config.js";
import { ALTERNATE_BASE_URL, localPresetResolver } from "../src/local-preset.js";
import { Reach } from "../src/agent/reach.js";

// servers: base URL -> model ids it lists. Anything else refuses the connection.
function fake(servers) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const ids = servers[url.replace(/\/models$/, "")];
    if (!ids) throw new Error("ECONNREFUSED");
    return new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }));
  };
  return { calls, resolve: localPresetResolver({ fetch }) };
}

test("8130 wins when it answers, without asking 8000", async () => {
  const f = fake({ [DEFAULT_PROVIDER.baseUrl]: ["qwen4"], [ALTERNATE_BASE_URL]: ["qwen4"] });
  assert.equal(await f.resolve(DEFAULT_PROVIDER), DEFAULT_PROVIDER.baseUrl);
  assert.deepEqual(f.calls, [`${DEFAULT_PROVIDER.baseUrl}/models`]);
});

test("8000 serving the preset's model is used when 8130 is silent", async () => {
  const f = fake({ [ALTERNATE_BASE_URL]: ["qwen4"] });
  assert.equal(await f.resolve(DEFAULT_PROVIDER), ALTERNATE_BASE_URL);
});

test("an unrelated server on 8000 is not used", async () => {
  const f = fake({ [ALTERNATE_BASE_URL]: ["llama"] });
  assert.equal(await f.resolve(DEFAULT_PROVIDER), DEFAULT_PROVIDER.baseUrl);
});

test("an edited preset keeps its own address and is not probed", async () => {
  const f = fake({ [ALTERNATE_BASE_URL]: ["qwen4"] });
  const own = { ...DEFAULT_PROVIDER, baseUrl: "http://127.0.0.1:9999/v1" };
  assert.equal(await f.resolve(own), own.baseUrl);
  assert.deepEqual(f.calls, []);
});

test("reach counts the preset as up when only 8000 answers", async () => {
  const reach = new Reach(async (url) => url === ALTERNATE_BASE_URL, async () => ALTERNATE_BASE_URL);
  assert.equal(await reach.refresh(DEFAULT_PROVIDER), true);
  assert.equal(reach.known(DEFAULT_PROVIDER), true);
});
