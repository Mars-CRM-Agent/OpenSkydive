import assert from "node:assert/strict";
import test from "node:test";
import { creditsSource, creditsView } from "../src/account/credits-source.js";

test("credits source: OpenSkydive by default; mars is only a setting until the ledgers merge", () => {
  assert.equal(creditsSource({}, {}), "openskydive");
  assert.equal(creditsSource({ account: { creditsSource: "mars" } }, {}), "mars");
  assert.equal(creditsSource({}, { OPENSKYDIVE_CREDITS_SOURCE: "bogus" }), "openskydive");
  assert.deepEqual(creditsView({ account: { creditsSource: "mars" } }, {}), { configured: "mars", active: "openskydive" });
});
