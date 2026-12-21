// Safety guardrail middleware ("防手滑安全护栏") for OpenSkydive Live Bar.
// Enforces:
//   1. Self-protection (never lets the agent click its own approval dialog!)
//   2. App blacklist (or whitelist mode) + System Settings security pane block
//   3. Sensitive action confirmation (send, delete, pay, password, dangerous terminal commands, quit_app)
//   4. Modal occlusion guard helper (delegated from local-guard.mjs)
//   5. Fail-closed on config read errors or denied/timed-out approvals.

import { readFileSync } from 'node:fs';
export { ApprovalBroker } from './approval.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();

export function loadConfig(configPath) {
  const raw = readFileSync(configPath, 'utf8');
  return JSON.parse(raw);
}

const SENSITIVE_LABEL_RULES = [
  { category: 'send', reason: '即将执行发送/发布/提交操作', re: /(^|[\s:："'“”])(send|发送|发布|publish|post|submit|提交|群发|转发|forward|reply all|回复全部)([\s:："'“”.!]|$)/i },
  { category: 'delete', reason: '即将执行删除/清空/抹掉操作', re: /(delete|remove|删除|移到废纸篓|move to trash|empty trash|清倒废纸篓|清空|抹掉|erase|uninstall|卸载|格式化|format disk|永久删除|permanently delete)/i },
  { category: 'payment', reason: '即将执行支付/购买/转账操作', re: /(pay\b|付款|支付|buy\b|购买|purchase|checkout|结算|下单|transfer|转账|提现|withdraw|subscribe|订阅|确认订单|confirm order|发红包|红包|refund|退款)/i },
  { category: 'credentials', reason: '即将操作密码/密钥/授权信息', re: /(password|密码|passcode|口令|keychain|钥匙串|private key|私钥|api[_\s-]?key|access[_\s-]?token|secret|恢复密钥|recovery key|reset password|重置密码|修改密码|change password|grant access|允许访问|授权)/i },
  { category: 'system_perm', reason: '即将修改系统安全或隐私权限', re: /(privacy & security|隐私与安全性|accessibility|辅助功能|screen recording|屏幕录制|full disk access|完全磁盘访问|filevault|firewall|防火墙|gatekeeper|trust|信任证书)/i },
];

const DANGEROUS_SHELL_RE = /(?:^|[\s;&|`(])(rm\s|sudo\s|su\s|chmod\s|chown\s|chflags\s|dd\s|mkfs|diskutil\s+(erase|partition|zero)|killall\s|pkill\s|shutdown\b|reboot\b|halt\b|launchctl\s+(load|unload|bootout|remove)|defaults\s+(write|delete)|security\s+(add|delete|unlock|dump|find-generic-password|find-internet-password)|git\s+(push|reset\s+--hard|clean\s+-fd)|ssh\s|scp\s|rsync\s|osascript\s|curl\b.*\|\s*(sh|bash|zsh)|wget\b.*\|\s*(sh|bash|zsh)|>\s*\/dev\/|crontab\s|brew\s+uninstall)/i;

const DANGEROUS_KEYS_RE = /^(cmd|command|super|meta)\+(shift\+)?(backspace|delete|q)$/i;
const SENSITIVE_SUBMIT_KEYS_RE = /^(return|enter|cmd\+return|cmd\+enter)$/i;

export function matchesList(app, list = []) {
  const target = norm(app);
  if (!target) return false;
  return list.some((entry) => {
    const e = norm(entry);
    if (!e) return false;
    return target === e || (e.length >= 4 && target.includes(e));
  });
}

export function isSystemSettingsApp(app) {
  const a = norm(app);
  return a === 'system settings' || a === 'system preferences' || a === '系统设置' || a === '系统偏好设置' || a === 'com.apple.systempreferences';
}

export function isBlockedApp(app, safety) {
  if (typeof app !== 'string' || !norm(app)) return { blocked:true, reason:'Missing application' };
  if (matchesList(app, safety.selfApps ?? ['SkydiveBar', 'local.livebar.skydivebar'])) {
    return { blocked: true, reason: `禁止操作 SkydiveBar 自身窗口 (${app})` };
  }
  if (!safety.enabled) return null;
  if (safety.mode === 'whitelist') {
    const wl = safety.whitelistApps ?? [];
    if (!wl.some(entry => norm(entry) === norm(app))) {
      return { blocked: true, reason: `应用不在白名单中 (${app})` };
    }
    return null;
  }
  if (matchesList(app, safety.blacklistApps ?? [])) {
    return { blocked: true, reason: `命中安全黑名单，禁止操作 (${app})` };
  }
  return null;
}

export function checkSettingsPaneBlocked(app, axText, safety) {
  if (!safety.enabled || !isSystemSettingsApp(app) || typeof axText !== 'string') return null;
  const low = axText.toLowerCase();
  const panes = safety.blacklistSettingsPanes ?? [];
  for (const pane of panes) {
    const p = norm(pane);
    if (!p) continue;
    // Match window title line or active heading, not just an unfocused sidebar item.
    const firstLine = low.split('\n', 1)[0] ?? '';
    if (firstLine.includes(p)) {
      return { blocked: true, reason: `系统设置安全/隐私面板已锁定 (${pane})` };
    }
  }
  return null;
}

export function extractElementLine(axText, index) {
  if (typeof axText !== 'string' || !Number.isInteger(index)) return '';
  const re = new RegExp(`^\\s*${index}\\s+(.+)$`, 'm');
  const m = axText.match(re);
  return m ? m[1].trim() : '';
}

export function extractFocusedLine(axText) {
  if (typeof axText !== 'string') return '';
  const lines = axText.split('\n');
  for (const ln of lines) {
    if (/\bfocused\b|焦点|active/i.test(ln)) return ln.trim();
  }
  return '';
}

export function isTerminalApp(app, safety) {
  return matchesList(app, safety.terminalApps ?? ['Terminal', '终端', 'com.apple.Terminal', 'iTerm', 'iTerm2', 'Warp', 'Ghostty', 'Alacritty', 'kitty']);
}

export function normalizeHttpUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s || /\s/.test(s)) return null;
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || !u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const SAFE_CHROME_HOSTS = new Set(['dino', 'newtab', 'new-tab-page', 'version', 'credits']);

export function normalizeSafeChromeUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s || /\s/.test(s)) return null;
  const m = /^chrome:\/\/([a-z0-9-]+)\/?$/i.exec(s);
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (!SAFE_CHROME_HOSTS.has(host)) return null;
  return `chrome://${host}/`;
}

export function isChromiumBrowser(app) {
  const a = norm(app);
  return /(google chrome|chromium|brave|microsoft edge|msedge|arc|vivaldi|com\.google\.chrome|com\.brave\.browser|com\.microsoft\.edgemac|company\.thebrowser\.browser)/.test(a);
}

// Evaluate a single tool call against blacklist + sensitive rules.
// Returns:
//   { decision: 'allow' }
//   { decision: 'block', reason }
//   { decision: 'confirm', category, reason, summary }
export function evaluateToolCall({ name, args = {}, axText = '', safety = {}, userInstruction = '' }) {
  const allowedActions = safety.allowedLocalActions ?? [
    'observe', 'click', 'type_text', 'press_key', 'scroll', 'wait_for', 'open_app', 'open_url', 'activate_app', 'quit_app',
  ];
  if (!allowedActions.includes(name)) {
    return { decision: 'block', reason: `工具未获允许 (${name})` };
  }

  const app = args.app ?? (name === 'open_url' ? 'Google Chrome' : '');
  const blocked = isBlockedApp(app, safety);
  if (blocked) return { decision: 'block', reason: blocked.reason };

  if (name === 'open_url') {
    if (!['google chrome','chromium','safari','microsoft edge','brave browser','firefox','arc','vivaldi'].includes(norm(app))) {
      return { decision:'block', reason:'Expected a browser name' };
    }
    const raw = String(args.url ?? '').trim();
    const normalized = normalizeHttpUrl(raw) ?? normalizeSafeChromeUrl(raw);
    if (!normalized) {
      return { decision: 'block', reason: `仅允许打开合法的 http/https 或安全的 chrome:// 网址 (${raw.slice(0, 80)})` };
    }
    if (!safety.enabled) return { decision: 'allow' };
    return { decision: 'allow' };
  }

  // Also check file path for open_app targeting sensitive locations.
  if (name === 'open_app' && typeof args.file === 'string') {
    if (safety.confirmFileOpen || /\.ssh|keychain|\.gnupg|\.env\b|id_rsa|id_ed25519|credentials|passwords?\./i.test(args.file)) {
      return {
        decision: 'confirm',
        category: 'credentials',
        reason: '即将打开可能包含密钥或凭据的文件',
        summary: `在 ${app} 中打开 ${args.file}`,
      };
    }
  }

  if (!safety.enabled) return { decision: 'allow' };

  // System Settings security/privacy pane check (read-only observe is still blocked if already inside a locked pane? Allow observe so agent sees it's locked, block inputs!)
  if (name !== 'observe' && name !== 'wait_for') {
    const paneBlock = checkSettingsPaneBlocked(app, axText, safety);
    if (paneBlock) return { decision: 'block', reason: paneBlock.reason };
  }

  if (name === 'observe' || name === 'wait_for' || name === 'scroll') {
    return { decision: 'allow' };
  }

  if (name === 'quit_app') {
    if (safety.confirmQuitApp !== false) {
      return {
        decision: 'confirm',
        category: 'quit',
        reason: '即将退出整个应用（可能关闭所有窗口和标签页）',
        summary: `退出应用：${app}`,
      };
    }
    return { decision: 'allow' };
  }

  if (name === 'open_app' || name === 'activate_app') {
    return { decision: 'allow' };
  }

  if (name === 'click') {
    const elLine = Number.isInteger(args.element) ? extractElementLine(axText, args.element) : '';
    const inspect = `${args.description ?? ''} ${args.option ?? ''} ${elLine}`.trim();
    if (isSystemSettingsApp(app)) {
      const panes = safety.blacklistSettingsPanes ?? [];
      for (const pane of panes) {
        if (norm(inspect).includes(norm(pane))) {
          return { decision: 'block', reason: `禁止进入系统安全/隐私设置 (${pane})` };
        }
      }
    }
    for (const rule of SENSITIVE_LABEL_RULES) {
      if (rule.re.test(inspect)) {
        return {
          decision: 'confirm',
          category: rule.category,
          reason: rule.reason,
          summary: `在 ${app} 点击：${(elLine || args.description || `#${args.element}`).slice(0, 140)}`,
        };
      }
    }
    // Check if clicking into a password/keychain menu item even by coordinate description
    return { decision: 'allow' };
  }

  if (name === 'type_text') {
    const text = String(args.text ?? '');
    const focused = extractFocusedLine(axText);
    if (/(secure text field|password|密码|口令)/i.test(focused)) {
      return {
        decision: 'confirm',
        category: 'credentials',
        reason: '即将在密码框中输入内容',
        summary: `在 ${app} 的密码输入框输入 (${text.length} 个字符)`,
      };
    }
    if (isTerminalApp(app, safety) && DANGEROUS_SHELL_RE.test(text)) {
      return {
        decision: 'confirm',
        category: 'dangerous_command',
        reason: '即将在终端中输入高风险命令',
        summary: `终端 (${app}) 输入：${text.slice(0, 140)}`,
      };
    }
    return { decision: 'allow' };
  }

  if (name === 'press_key') {
    const key = String(args.key ?? '').trim();
    if (DANGEROUS_KEYS_RE.test(key)) {
      return {
        decision: 'confirm',
        category: 'destructive_key',
        reason: `即将按下高危快捷键 (${key})`,
        summary: `在 ${app} 按下 ${key}`,
      };
    }
    if (isTerminalApp(app, safety) && SENSITIVE_SUBMIT_KEYS_RE.test(key)) {
      return {
        decision: 'confirm',
        category: 'dangerous_command',
        reason: '即将在终端按回车执行命令',
        summary: `在终端 (${app}) 按下 ${key}`,
      };
    }
    // Check if user is in a known chat/mail app and pressing Return/Cmd+Return to send.
    if (SENSITIVE_SUBMIT_KEYS_RE.test(key) && /(wechat|微信|mail|邮件|messages|信息|slack|discord|feishu|飞书|lark|telegram|dingtalk|钉钉)/i.test(`${app}`)) {
      return {
        decision: 'confirm',
        category: 'send',
        reason: '即将在通讯/邮件应用中按回车（可能直接发送消息）',
        summary: `在 ${app} 按下 ${key}`,
      };
    }
    return { decision: 'allow' };
  }

  return { decision: 'allow' };
}
