#!/usr/bin/env node
import assert from 'node:assert/strict';
import { distillAx, detectLoginOrChallenge, findOmniboxIndex, findSearchBoxIndex } from './ax-distiller.mjs';

// Build a synthetic Taobao-like 60K+ AX tree where search box is past char 5000 and login wall is past char 50000
const shells = Array.from({ length: 120 }, (_, i) =>
  `\t\t\t${i + 10} 组 Secondary Actions: Show Menu, Scroll To Visible`
).join('\n');
const junkProducts = Array.from({ length: 900 }, (_, i) =>
  `\t\t\t\t${200 + i} 组 Secondary Actions: Show Menu, Scroll To Visible\n\t\t\t\t\t${200 + i} 文本 Value: 普通杂物商品描述非常长用来填充字符_${i}_abcde`
).join('\n');

const fakeTaobao = [
  'Window: "淘宝 - Google Chrome", App: Google Chrome.',
  '0 标准窗口 淘宝 - Google Chrome, Secondary Actions: Raise',
  '\t4 按钮 (disabled) 返回, Secondary Actions: Show Menu',
  '\t9 文本栏 地址和搜索栏, Value: https://s.taobao.com/search?q=sample, Secondary Actions: Show Menu',
  shells,
  '\t107 按钮 搜索, Secondary Actions: Show Menu, Scroll To Visible',
  '\t110 组合框 请输入搜索文字, Secondary Actions: Show Menu, Scroll To Visible',
  junkProducts,
  '\t953 文本 Value: 扫码登录更安全',
  '\t967 文本栏 账号名/邮箱/手机号, Value: demo, Secondary Actions: Show Menu, Scroll To Visible',
  '\t974 安全文本栏 请输入登录密码, Secondary Actions: Show Menu, Scroll To Visible',
  '\t977 按钮 登录, Secondary Actions: Show Menu, Scroll To Visible',
].join('\n');

assert.ok(fakeTaobao.length > 50000, `expected >50K chars, got ${fakeTaobao.length}`);

const distilled = distillAx(fakeTaobao, { maxChars: 11500 });
assert.ok(distilled.length <= 12000, `expected <=12000 chars, got ${distilled.length}`);
assert.ok(distilled.includes('Window: "淘宝 - Google Chrome"'), 'window header preserved');
assert.ok(distilled.includes('9 文本栏 地址和搜索栏'), 'omnibox preserved with original index');
assert.ok(distilled.includes('107 按钮 搜索'), 'search button preserved with original index');
assert.ok(distilled.includes('110 组合框 请输入搜索文字'), 'search box preserved with original index');
assert.ok(distilled.includes('953 文本 Value: 扫码登录更安全'), 'login wall preserved with original index');
assert.ok(distilled.includes('974 安全文本栏 请输入登录密码'), 'password field preserved with original index');
assert.ok(distilled.includes('AUTH/CHALLENGE DETECTED'), 'login wall banner added');
assert.ok(!distilled.includes('Secondary Actions: Show Menu, Scroll To Visible'), 'noise suffixes stripped');

// Document order preserved (107 before 110 before 953 in the body after the alert banner)
assert.ok(distilled.indexOf('107 按钮 搜索') < distilled.indexOf('110 组合框 请输入搜索文字'));
assert.ok(distilled.indexOf('110 组合框 请输入搜索文字') < distilled.lastIndexOf('953 文本 Value: 扫码登录更安全'));

// Login detection & index finders
assert.ok(detectLoginOrChallenge(fakeTaobao).length >= 1);
assert.equal(findOmniboxIndex(fakeTaobao), 9);
assert.equal(findSearchBoxIndex(fakeTaobao), 110);

// Clean small AX stays untouched
const small = 'Window: "计算器", App: 计算器.\n0 标准窗口 计算器\n1 按钮 1';
assert.equal(distillAx(small, { maxChars: 11500 }), small);

// Icon-font empty text dropped on large tree
const iconNoise = 'Window: "X", App: Google Chrome.\n' + '\t2 文本 Value: \ue641\n'.repeat(200) + '\t99 按钮 搜索, Secondary Actions: Show Menu';
const dIcon = distillAx(iconNoise, { maxChars: 1000 });
assert.ok(!dIcon.includes('\ue641'), 'private-use icon font dropped');
assert.ok(dIcon.includes('99 按钮 搜索'));

console.log(`ALL AX DISTILLER TESTS PASSED (${fakeTaobao.length} -> ${distilled.length} chars)`);
