#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateToolCall, ApprovalBroker, normalizeHttpUrl, isChromiumBrowser } from './safety.mjs';
import { hasModalInAX } from './local-guard.mjs';

const cfg = JSON.parse(readFileSync(new URL('./config.example.json', import.meta.url), 'utf8'));
const safety = { ...cfg.safety, mode: 'blacklist' };
for (const app of ['Terminal', 'Fake Calculator', '', 'Safari']) {
  assert.equal(evaluateToolCall({name:'open_app',args:{app},safety:cfg.safety}).decision, 'block');
}
assert.equal(evaluateToolCall({name:'open_app',args:{app:'Calculator'},safety:cfg.safety}).decision, 'allow');

// 1. Self-protection (never click SkydiveBar!)
assert.equal(evaluateToolCall({ name: 'click', args: { app: 'SkydiveBar', element: 1 }, safety }).decision, 'block');
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'local.livebar.skydivebar' }, safety }).decision, 'block');

// 2. Blacklist blocks password managers & wallets
for (const app of ['1Password', 'com.1password.1password', 'Bitwarden', 'Keychain Access', '钥匙串访问', 'Passwords', 'com.apple.Passwords', 'Alipay']) {
  const r = evaluateToolCall({ name: 'open_app', args: { app }, safety });
  assert.equal(r.decision, 'block', `expected block for ${app}`);
}

// 3. System Settings security pane blocked
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'System Settings', element: 2 }, axText: 'Window: "Privacy & Security"\n2 button Allow', safety }).decision,
  'block'
);
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'System Settings', element: 5 }, axText: 'Window: "Appearance"\n5 button 隐私与安全性', safety }).decision,
  'block'
);
// Non-security pane allowed
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'System Settings', element: 5 }, axText: 'Window: "Appearance"\n5 button Dark', safety }).decision,
  'allow'
);

// 4. Sensitive actions trigger confirm
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'Mail', element: 3 }, axText: '3 button Send', safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'WeChat', element: 4 }, axText: '4 button 发送', safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'Finder', element: 7 }, axText: '7 menu item 移到废纸篓', safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'click', args: { app: 'Safari', element: 9 }, axText: '9 button 立即付款', safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'type_text', args: { app: 'Safari', text: 'synthetic-input' }, axText: '4 secure text field focused', safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'type_text', args: { app: 'Terminal', text: 'rm -rf ~/Desktop/foo' }, safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'type_text', args: { app: 'Terminal', text: 'ls -la' }, safety }).decision,
  'allow'
);
assert.equal(
  evaluateToolCall({ name: 'press_key', args: { app: 'WeChat', key: 'Return' }, safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'press_key', args: { app: 'Finder', key: 'cmd+backspace' }, safety }).decision,
  'confirm'
);
assert.equal(
  evaluateToolCall({ name: 'quit_app', args: { app: 'Safari' }, safety }).decision,
  'confirm'
);

// 5. Harmless everyday actions allowed (including short names that are substrings of blacklist IDs)
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'Calculator' }, safety }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'App' }, safety }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'Notes' }, safety }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'type_text', args: { app: 'Calculator', text: '12*12=' }, safety }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'observe', args: { app: 'Notes', screenshot: true }, safety }).decision, 'allow');

// 6. Whitelist mode
const wl = { ...safety, mode: 'whitelist', whitelistApps: ['Calculator'] };
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'Calculator' }, safety: wl }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'open_app', args: { app: 'Safari' }, safety: wl }).decision, 'block');

// 7. Approval broker allow / deny / abort
const events = [];
const broker = new ApprovalBroker({ timeoutMs: 2000, onEvent: (e) => events.push(e) });
const ac = new AbortController();
const p1 = broker.request({ category: 'send', reason: 'r', summary: 's', app: 'Mail', tool: 'click' }, ac.signal);
assert.equal(broker.list().length, 1);
ac.abort();
assert.deepEqual(await p1, { allowed: false, reason: 'stopped' });

const p2 = broker.request({ category: 'send', reason: 'r', summary: 's', app: 'Mail', tool: 'click' }, new AbortController().signal);
const id2 = broker.list()[0].id;
assert.equal(broker.decide(id2, true), true);
assert.deepEqual(await p2, { allowed: true, reason: 'user_allowed' });

// 8. Web dialog modal guard preserved
assert.equal(hasModalInAX('1 roleDescription="web dialog" Confirm'), true);
assert.equal(hasModalInAX('1 button Save'), false);

// 9. open_url validation & Chromium detection
assert.equal(normalizeHttpUrl('baidu.com'), 'https://baidu.com/');
assert.equal(normalizeHttpUrl('https://www.baidu.com'), 'https://www.baidu.com/');
assert.equal(normalizeHttpUrl('http://example.com/a?b=1'), 'http://example.com/a?b=1');
assert.equal(normalizeHttpUrl('file:///etc/passwd'), null);
assert.equal(normalizeHttpUrl('javascript:alert(1)'), null);
assert.equal(normalizeHttpUrl('chrome://settings'), null);
assert.equal(normalizeHttpUrl('not a url'), null);
assert.equal(evaluateToolCall({ name: 'open_url', args: { url: 'https://www.baidu.com', app: 'Google Chrome' }, safety }).decision, 'allow');
assert.equal(evaluateToolCall({ name: 'open_url', args: { url: 'file:///etc/passwd', app: 'Google Chrome' }, safety }).decision, 'block');
assert.equal(evaluateToolCall({ name: 'open_url', args: { url: 'javascript:alert(1)' }, safety }).decision, 'block');
assert.equal(isChromiumBrowser('Google Chrome'), true);
assert.equal(isChromiumBrowser('com.google.Chrome'), true);
assert.equal(isChromiumBrowser('Safari'), false);

console.log('ALL SAFETY TESTS PASSED');
