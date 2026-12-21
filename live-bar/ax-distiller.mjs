// Index-preserving AX tree distiller for OpenSkydive Live Bar.
// Compresses huge browser/Electron accessibility trees (e.g. Taobao 60K+ chars) down to compact,
// high-signal trees while preserving EVERY original numeric element index so OSDNative's axStore
// clicks remain 100% aligned, and guaranteeing login/captcha/dialog prompts survive truncation.

const NOISE_SUFFIX_RE = /,\s*(?:Secondary Actions:\s*(?:Show Menu|Raise|Scroll To Visible)(?:,\s*(?:Show Menu|Raise|Scroll To Visible))*|Scroll To Visible)(?=,|$)/gi;
const ELEMENT_LINE_RE = /^(\s*)(\d+)\s+(.+)$/;

const INTERACTIVE_ROLE_RE = /^(?:文本栏|安全文本栏|组合框|搜索栏|按钮|弹出式按钮|菜单按钮|链接|复选框|单选按钮|开关|标签|书签文件夹按钮|滑块|弹出式菜单|菜单项|关闭按钮|最小化按钮|全屏幕按钮|text field|secure text field|combo box|search field|button|pop up button|menu button|link|check box|radio button|switch|tab|menu item|slider|checkbox)(?:\s|$)/i;
const STRUCTURAL_SHELL_RE = /^(?:组|内容列表|列表|滚动区|分离器|工具栏|横幅|导航|表格|行|列|单元格|区域|主区域|页面|网页|group|list|scroll area|splitter|separator|toolbar|banner|navigation|table|row|column|cell|region|main|html 内容|web area)(?:\s|,|$)/i;
const PRIORITY_CONTENT_RE = /(地址和搜索栏|address and search bar|omnibox|请输入搜索|搜索|search|百度一下|登录|扫码登录|密码登录|短信登录|请登录|立即登录|请输入登录密码|验证您是真人|安全验证|滑块验证|captcha|cloudflare|dialog|sheet|弹窗|确定|取消|关闭|close|submit|提交|¥\s*\d|￥\s*\d|\$\s*\d)/i;
const LOGIN_WALL_RE = /(扫码登录|请输入登录密码|请重新登录|账号名\/邮箱\/手机号|验证您是真人|安全验证|captcha|cloudflare|turnstile|亲，请登录)/i;
const PURE_EMPTY_TEXT_RE = /^(?:文本|static text|text)(?:\s+Value:\s*[\s\u00a0\ue000-\uf8ff]*)?$/i;

function cleanLine(raw) {
  let s = raw.replace(NOISE_SUFFIX_RE, '');
  s = s.replace(/,\s*Secondary Actions:\s*$/i, '');
  s = s.replace(/,\s*$/g, '');
  return s.trimEnd();
}

export function detectLoginOrChallenge(axText) {
  if (typeof axText !== 'string' || !axText) return [];
  const hits = [];
  const seen = new Set();
  for (const raw of axText.split('\n')) {
    const t = raw.trim();
    if (!t || !LOGIN_WALL_RE.test(t)) continue;
    const cleaned = cleanLine(t).slice(0, 120);
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      hits.push(cleaned);
      if (hits.length >= 6) break;
    }
  }
  return hits;
}

export function distillAx(rawAx, opts = {}) {
  const maxChars = Number.isFinite(opts.maxChars) && opts.maxChars > 200 ? opts.maxChars : 11500;
  if (typeof rawAx !== 'string' || !rawAx) return '';
  if (rawAx.length <= maxChars && !opts.alwaysClean) return rawAx;

  const lines = rawAx.split('\n');
  const header = lines[0]?.startsWith('Window:') ? lines[0].trim() : '';
  const bodyStart = header ? 1 : 0;

  // Classify every element line while keeping original index verbatim.
  const kept = []; // { tier, line, origOrder }
  const seenText = new Set();

  for (let i = bodyStart; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const m = ELEMENT_LINE_RE.exec(raw);
    if (!m) {
      const c = cleanLine(raw).trim();
      if (c && c.length <= 220) kept.push({ tier: 1, line: c, origOrder: i });
      continue;
    }
    const [, indent, idxStr, restRaw] = m;
    const rest = cleanLine(restRaw).trim();
    if (!rest) continue;
    // Skip icon-font private-use glyphs or empty static text nodes.
    if (PURE_EMPTY_TEXT_RE.test(rest)) continue;

    const isInteractive = INTERACTIVE_ROLE_RE.test(rest);
    const isPriority = PRIORITY_CONTENT_RE.test(rest);
    const isShell = STRUCTURAL_SHELL_RE.test(rest);
    const hasValue = /\bValue:\s*\S/.test(rest);
    const isTitle = /^(?:标准窗口|窗口|标题|对话框|表单|window|heading|dialog|sheet|alert)(?:\s|,|$)/i.test(rest);
    const isText = /^(?:文本|static text|text)\s+Value:\s*/i.test(rest);

    // Drop pure empty container shells unless they carry priority/dialog keywords or a window/tab title.
    if (isShell && !isPriority && !hasValue && !/^(?:html 内容\s+\S|工具栏\s+\S)/i.test(rest)) {
      continue;
    }
    // Collapse generic bare `组 ...` wrappers that only repeat window title or help nothing.
    if (/^(?:组|group)(?:\s|,|$)/i.test(rest) && !isPriority && !/\bHelp:\s*\S/i.test(rest)) {
      continue;
    }
    // Skip noisy Chrome extension popups? No, keep interactive toolbar items with compact formatting.

    const depth = Math.min(3, Math.floor(indent.replace(/\t/g, '  ').length / 4));
    const compactIndent = ' '.repeat(depth);
    const outLine = `${compactIndent}${idxStr} ${rest}`;

    // Deduplicate identical trailing static text (keep interactive elements even with duplicate titles).
    if (isText && !isPriority) {
      const valKey = rest.slice(0, 80);
      if (seenText.has(valKey)) continue;
      seenText.add(valKey);
    }

    // Tier 0 = must-keep (window, search box, address bar, login/challenge, dialogs, prices)
    // Tier 1 = interactive controls & headings
    // Tier 2 = meaningful static text / links without priority
    // Tier 3 = other compact context
    let tier = 3;
    if (isPriority || isTitle || /^(?:标准窗口|安全文本栏|组合框|搜索栏|文本栏|secure text field|combo box|search field|text field)(?:\s|$)/i.test(rest)) {
      tier = 0;
    } else if (isInteractive) {
      tier = 1;
    } else if (isText || hasValue) {
      tier = 2;
    }
    kept.push({ tier, line: outLine, origOrder: i });
  }

  // Build alert banner for login/challenge walls so the model sees them IMMEDIATELY at the top.
  const wallHits = detectLoginOrChallenge(rawAx);
  const banner = wallHits.length
    ? `[AUTH/CHALLENGE DETECTED in page AX: ${wallHits.slice(0, 3).join(' | ')}]`
    : '';

  const prefixParts = [];
  if (header) prefixParts.push(header);
  if (banner) prefixParts.push(banner);
  const prefix = prefixParts.join('\n');
  let budget = maxChars - prefix.length - 64;

  // Select entries by priority tier, then restore ORIGINAL document order!
  const chosen = [];
  const chosenIdx = new Set();
  for (const tier of [0, 1, 2, 3]) {
    if (budget <= 0) break;
    for (let k = 0; k < kept.length; k++) {
      if (kept[k].tier !== tier) continue;
      const cost = kept[k].line.length + 1;
      if (cost <= budget) {
        chosen.push(kept[k]);
        chosenIdx.add(k);
        budget -= cost;
      }
    }
  }
  chosen.sort((a, b) => a.origOrder - b.origOrder);

  const droppedCount = kept.length - chosen.length;
  const suffix = droppedCount > 0
    ? `\n... (distilled from ${rawAx.length} chars; ${droppedCount} lower-priority nodes omitted, original element indices preserved)`
    : (rawAx.length > maxChars ? `\n... (distilled from ${rawAx.length} chars; original element indices preserved)` : '');

  return [prefix, ...chosen.map((x) => x.line)].filter(Boolean).join('\n') + suffix;
}

// Lookup the numeric element index of a browser's omnibox/address bar in raw AX.
export function findOmniboxIndex(rawAx) {
  if (typeof rawAx !== 'string' || !rawAx) return null;
  for (const line of rawAx.split('\n')) {
    const m = /^\s*(\d+)\s+(?:文本栏|text field)\s+(?:地址和搜索栏|address and search bar|omnibox)(?:\s|,|$)/i.exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}

// Lookup the numeric element index of an in-page search box (excluding browser omnibox).
export function findSearchBoxIndex(rawAx) {
  if (typeof rawAx !== 'string' || !rawAx) return null;
  for (const line of rawAx.split('\n')) {
    if (/(地址和搜索栏|address and search bar|omnibox|标签页搜索)/i.test(line)) continue;
    const m = /^\s*(\d+)\s+(?:组合框|文本栏|搜索栏|combo box|text field|search field)\s+.*?(?:搜索|search|keyword|query)/i.exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}
