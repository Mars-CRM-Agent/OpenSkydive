// The brain and the judge heard different names: ask, open nothing (src/agent/heard-name.js). Words and addresses from the test PC.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openedWord, unclearName } from "../src/agent/heard-name.js";

const open = (url) => ["open_app", { app: "browser", url }], find = (search) => ["open_app", { app: "msedge.exe", search }];

test("the word asked to open, without what describes it", () => {
  for (const [w, x] of [["打开 Turn 后台", "Turn"], ["打开Terran后台。", "Terran"], ["帮我打开 Temu 商家后台", "Temu"], ["Open Temu in the browser", "Temu"], ["在浏览器里打开 github 官网", "github"],
    ["打开积木后台", null], ["在浏览器里打开拼多多", null], ["在 Edge 搜索 Shopee Seller Centre", null], ["打开记事本，写一句 hello", null], ["", null], [null, null]]) assert.equal(openedWord(w), x, String(w));
});

test("a site that is not the word the judge heard is asked about", () => {
  for (const [w, c] of [["打开 Turn 后台", open("https://seller.temu.com/")], ["打开 Terran 后台", open("https://seller.shopee.cn/")], ["打开 Chrome 后台", open("https://kuajing.temu.com")], ["打开 Turn 后台", find("Temu 卖家后台")]]) {
    const why = unclearName(w, ...c);
    assert.match(why ?? "", /not heard clearly/, w); assert.match(why, /Ask the user one short question/);
  }
});

test("the subtitle counts too, unless its word only spells the same sound", () => {
  assert.match(unclearName(["打开 Temu 后台", "打开 Turn 后台。"], ...open("https://kuajing.temu.com/")) ?? "", /"Turn"/);
  for (const sub of ["打开 Tim 。", "打开题目后台。", "Open Temu in the browser.", undefined]) assert.equal(unclearName(["打开 Temu", sub], ...open("https://www.temu.com/")), null, sub);
});

test("names that fit, known sites, Chinese names and other tools go ahead", () => {
  for (const [w, c] of [["打开 Temu 后台", open("https://seller.temu.com/")], ["打开 Temu 后台", open("https://seller.kuajingmaihuo.com")], ["打开 Turn 后台", find("Turn 后台")], ["打开 Turn 后台", open("https://turn.com/login")],
    ["打开 gmail", open("https://mail.google.com")], ["打开积木后台", open("https://seller.temu.com/")], ["在浏览器里打开拼多多", open("pinduoduo.com")], ["在 Edge 里搜一下 Shopee Seller Centre", find("Shopee Seller Centre")],
    ["打开 Turn 后台", ["open_app", { app: "Notepad.exe" }]], ["打开 Turn 后台", ["observe", { app: "msedge.exe" }]], ["", open("https://seller.temu.com/")]]) assert.equal(unclearName(w, ...c), null, `${w} ${JSON.stringify(c)}`);
});
