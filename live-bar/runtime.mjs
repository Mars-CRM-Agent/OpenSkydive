import { Runtime } from '../src/tools.js';
import { maxTurnsFor } from './turn-budget.mjs';

export function makeRuntime({cfg,model,helper,MARS_LOG_DIR,audit,executor}) {
  const rtCfg = {
    logDir: MARS_LOG_DIR,
    executor: { backend: 'native', nativeApp: helper },
    provider: model,
    providers: [model],
    agent: {
      provider: model.name,
      decider: 'local',
      speed: 'fast',
      maxTurns: maxTurnsFor(cfg),
      instructions: [
        'Reply concisely in the user language (Chinese if the user wrote Chinese).',
        'To open a website homepage or direct URL (e.g., 打开百度, open taobao.com), call open_url with a full https:// URL.',
        'To search inside an already-open website (e.g., 百度搜索, 淘宝搜索), click the webpage search input box (文本栏/组合框 like 请输入搜索文字), type_text the keyword, then CLICK the webpage 搜索 / 百度一下 button (do NOT type search queries into Chrome top 地址和搜索栏, and prefer clicking the search button over pressing Return in background Chrome).',
        'If the page AX shows [AUTH/CHALLENGE DETECTED] or a login/captcha wall (扫码登录, 请输入登录密码, 验证您是真人), stop immediately and tell the user to complete login/verification; never report unrelated background items as search results.',
        'Always respect safety guardrails: if a tool returns blocked or denied, stop retrying that action and explain plainly to the user.',
        'Only mention tasks from the current request; never repeat unrelated old unfinished tasks.',
        'For moving content such as a game canvas, observe with screenshot true and compare the actual images. Unchanged accessibility text alone does not mean the image is frozen. Stop when the requested goal is met or a genuine blocker is visible. Do not infer turn limits from older reports.',
        'Never ask the user to disable guardrails or inspect SkydiveBar itself.',
      ].join('\n'),
    },
  };

  const rt = new Runtime(rtCfg, { executor, desk: 'front', log: (m) => audit({ type: 'mars_log', msg: m }) });
  // Do not send a list of unrelated windows to the model.
  rt.screen = null;
  return rt;
}

export function applyLimits(run, liveMaxContext) {
  if (run.limits && liveMaxContext > 0) {
    run.limits.context = liveMaxContext;
    if (liveMaxContext <= 16384) {
      run.limits.pruneHigh = Math.min(run.limits.pruneHigh, Math.round(liveMaxContext * 0.40));
      run.limits.pruneLow = Math.min(run.limits.pruneLow, Math.round(liveMaxContext * 0.24));
      run.limits.observe = Math.min(run.limits.observe, Math.round(liveMaxContext * 0.45));
      run.limits.keepTail = Math.min(run.limits.keepTail, Math.round(liveMaxContext * 0.15));
    } else {
      const cap = Math.min(liveMaxContext, 131072);
      run.limits.pruneHigh = Math.round(cap * 0.65);
      run.limits.pruneLow = Math.round(cap * 0.40);
      run.limits.observe = Math.round(cap * 0.65);
      run.limits.keepTail = Math.round(cap * 0.25);
    }
  }
}
