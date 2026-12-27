// A declined step ends the run with its own kind (deletion, post, message, payment), and the usage
// log counts the user's no as `aborted`, not as a missing permission.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PaymentDeclined, declinedNote, declinedNoteIn } from "../src/consent/index.js";
import { errorCode } from "../src/telemetry/record.js";

const failed = (kind) => [{ app: "Mail" }, { failed: { payment: new PaymentDeclined("declined", "zh", kind).payment } }];

test("the end note names the declined kind, not payment for all", () => {
  assert.equal(declinedNote(failed("payment")), "payment not approved");
  assert.equal(declinedNote(failed("delete")), "deletion not approved");
  assert.equal(declinedNote(failed("publish")), "post not approved");
  assert.equal(declinedNote(failed("message")), "message not approved");
  assert.equal(declinedNote([{ app: "Mail" }]), null);
});

test("a delegated run reads the kind from the tool note it was given", () => {
  for (const kind of ["payment", "delete", "publish", "message"]) {
    const note = `error: ${new PaymentDeclined("stopped", "en", kind).message}`;
    assert.equal(declinedNoteIn(note), declinedNote(failed(kind)));
  }
  assert.equal(declinedNoteIn("error: no element"), null);
});

test("the usage log counts a declined step as aborted; an unapproved app stays permission", () => {
  for (const n of ["payment", "deletion", "post", "message"]) assert.equal(errorCode(`${n} not approved`), "aborted");
  assert.equal(errorCode("com.apple.mail was not approved"), "permission");
});
