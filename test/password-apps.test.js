// Password managers by the ids their installed packages and store listings have: one the user typed to open is shown and
// nothing more, spoken words do not open it, and no input goes to it (src/executor/highrisk.js, src/agent/kept-apps.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { appRun } from "../src/agent/direct.js";
import { asksToOpen, keptHit, KeptApps } from "../src/agent/kept-apps.js";
import { Thread } from "../src/agent/thread.js";
import { toPlan } from "../src/agent/tools.js";
import { AppMemory } from "../src/apps/memory.js";
import { HIGH_RISK } from "../src/executor/approvals.js";
import { assertNotHighRisk, highRiskRefusal, knownHighRisk } from "../src/executor/highrisk.js";
import { isSecret } from "../src/point/secret-windows.js";
import { app, APPS, fakeDesk, inventory } from "./fake-apps.js";

const ICLOUD = "AppleInc.iCloud_nzyj5cx40ttqa!iCloud", VAULT = "AppleInc.iCloud_nzyj5cx40ttqa!iCloudPasswords";
const WIN = [[VAULT, "iCloud 密码"], ["stpass.exe", "Sticky Password"], ["kpm.exe", "Kaspersky Password Manager"], ["Buttercup.exe", "Buttercup"],
  ["ZohoCorp.ZohoVaultWindows_hfrrf6a1akhx2!ZohoVaultDesktopApp", "Zoho Vault"], ["pwsafe.exe", "Password Safe"], ["app.padloc", "Padloc"],
  ["Passbolt.Passbolt_knr9d7csm7gng!App", "Passbolt"]].map(([id, name]) => app(id, name));
const MAC = [["com.kaspersky.kpm", "Kaspersky Password Manager"], ["com.outercorner.Secrets", "Secrets"], ["pw.buttercup.desktop", "Buttercup"],
  ["com.zoho.vault.mac", "Zoho Vault"], ["com.symantec.NortonPasswordManager.combined", "Norton Password Manager"], ["org.pwsafe.pwsafe", "pwsafe"],
  ["com.app77.pwsafemac", "pwSafe"], ["app.padloc", "Padloc"], ["com.passbolt.safari", "Passbolt"]].map(([id, name]) => app(id, name));
const OTHERS = [app(ICLOUD, "iCloud"), app("AppleInc.iCloud_nzyj5cx40ttqa!iCloudPhotoViewer", "iCloud 共享相簿"), app("com.example.secrets-game", "Secrets of the Garden"), app("com.example.notes", "Secrets")];
const SYSTEMS = [["win32", WIN], ["darwin", MAC]];
const noAsk = { resolve: null, cache: false };

// The direct route for one sentence: the ids it showed.
async function direct(words, input, list, os) {
  const shown = [], thread = new Thread(), runs = { rt: { run: (fn) => fn(), apps: inventory(list), log() {} }, appMemory: new AppMemory(), threads: { pick: () => thread }, runs: new Map(), active: null, publish() {}, start() {} };
  const run = appRun(runs, words, { context: { input }, os, deps: { desk: fakeDesk(), show: async (a) => { shown.push(a.id); return { ok: true, launched: true }; } } });
  await run?.closed;
  return shown;
}
const plan = (instruction, input, list, os, id) => new KeptApps({ instruction, aim: { list } }, { context: { input }, os }).plan("open_app", { app: id });

test("each one is a password manager, by id and from the app list", () => {
  for (const [, list] of SYSTEMS) for (const a of list) {
    assert.equal(knownHighRisk(a.id)?.kind, "password", a.id);
    assert.equal(keptHit(a.name, list)?.kind, "password", a.name);
    assert.match(toPlan("open_app", { app: a.id }).error ?? "", /^refused/, a.id);
    assert.ok(HIGH_RISK.has(a.id.toLowerCase()), `never on the approvals list: ${a.id}`);
  }
  for (const s of ["iCloudPasswords.exe", "C:\\Program Files\\WindowsApps\\AppleInc.iCloud_15.11.50.0_x64__nzyj5cx40ttqa\\iCloud\\iCloudPasswords.exe", "iCloud Passwords", "iCloud 密碼"]) assert.equal(knownHighRisk(s)?.kind, "password", s);
  for (const id of ["com.dashlane.dashlanephonefinal", "com.callpod.keepermac.lite", "com.keepersecurity.passwordmanager", "com.markmcguill.strongbox", "com.nordsec.nordpass", "com.siberSystems.RoboForm", "com.lastpass.LastPass"]) assert.equal(knownHighRisk(id)?.kind, "password", id);
});

test("spoken words do not open it; the same words typed do", async () => {
  for (const [os, list] of SYSTEMS) for (const a of list) {
    const words = `打开 ${a.name}`, all = [...APPS(), ...list];
    for (const input of ["voice", "dictated"]) {
      assert.deepEqual(await direct(words, input, all, os), [], `${input}: ${words}`);
      assert.match(plan(words, input, all, os, a.id)?.error ?? "", /^refused/, `${input}: ${words}`);
    }
    assert.ok(asksToOpen(words, keptHit(a), { list: all, os }), words);
    assert.equal(plan(words, "typed", all, os, a.id)?.open, a.id, `typed: ${words}`);
  }
  assert.deepEqual(await direct("打开 iCloud 密码", "typed", [...APPS(), ...WIN], "win32"), [VAULT]);
});

test("no click or text goes to it, and its window is covered in pictures", async () => {
  for (const [, list] of SYSTEMS) for (const a of list) {
    await assert.rejects(assertNotHighRisk(a.id, noAsk), { code: "high_risk" }, a.id);
    for (const step of [{ click: "Copy" }, { type: "x" }, { key: "cmd+c" }]) assert.equal((await highRiskRefusal(a.id, [step]))?.i, 0, a.id);
    assert.ok(isSecret({ app: a.id, owner: a.name }), a.id);
  }
  for (const owner of ["iCloudPasswords", "stpass", "kpm", "pwsafe"]) assert.ok(isSecret({ owner }), owner);
  assert.ok(isSecret({ owner: "ApplicationFrameHost", title: "iCloud 密码" }));
});

test("iCloud itself and apps with an everyday word in their name are as before", async () => {
  for (const a of OTHERS) {
    assert.equal(keptHit(a), null, a.name);
    await assertNotHighRisk(a.id, noAsk);
  }
  for (const s of ["iCloudHome.exe", "iCloudDrive.exe", "iCloud", "Secrets", "Sticky Notes", "Vault", "Norton 360", "Kaspersky"]) assert.equal(knownHighRisk(s), null, s);
  assert.deepEqual(await direct("打开 iCloud", "voice", [...APPS(), ...OTHERS, ...WIN], "win32"), [ICLOUD]);
});
