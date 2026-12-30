# OpenSkydive settings, permissions and troubleshooting

<!-- updatedAt: 2026-12-28 -->

## Permissions and onboarding (macOS)
<!-- keywords: 权限,權限,辅助功能,輔助使用,录屏,錄影,屏幕录制,螢幕錄製,麦克风,麥克風,引导,引導,拖拽,拖曳,无法操作,無法操作,开了权限,開了權限,permission,accessibility,screen recording,microphone,onboarding,grant -->

OpenSkydive's default macOS executor is its own bundled helper (`OpenSkydiveNative.app` inside
`OpenSkydive.app`). It needs **no ChatGPT or Codex app, account or sign-in**.

Three macOS permissions are requested during onboarding:
1. **Accessibility (辅助功能 / 輔助使用):** lets OpenSkydive read UI elements and click or type in
   background apps without moving your pointer.
2. **Screen Recording (屏幕录制 / 螢幕錄製):** lets OpenSkydive capture the target app's window
   (even behind other windows) via ScreenCaptureKit.
3. **Microphone (麦克风 / 麥克風):** used only while OpenSkydive listens: voice mode you start (tap the voice key, hold it to talk, or click the waveform button); voice mode that starts by itself when you turn it on in Settings > Voice ("Start listening when the command bar opens", also for a Dock icon click, and "Start voice mode when OpenSkydive opens", which stops after 5 minutes without an accepted command); and, with voice feedback on, a short listen for your answer after OpenSkydive reads a payment question aloud.

**Important after granting permissions:**
- If OpenSkydive does not appear in a System Settings privacy list, drag the OpenSkydive app tile
  from the onboarding helper panel directly into the list and switch it on.
- After toggling Accessibility or Screen Recording on macOS, **quit OpenSkydive completely and
  reopen it once** if actions or the virtual cursor still do not respond.
- You can reopen the permissions screen anytime via `openskydive://permissions` or the menu bar.

## Command bar, shortcuts and voice input
<!-- keywords: 命令栏,命令列,指令栏,指令列,快捷键,快捷鍵,热键,熱鍵,语音,語音,说话,說話,停止,打断,打斷,whisper,sensevoice,parakeet,词表,詞表,command bar,shortcut,hotkey,voice,speech,stop,steer,dictation -->

- **Open / close command bar:** `Ctrl+Space` on macOS, `Ctrl+Alt+Space` on Windows (defaults; customizable in Settings → Shortcuts).
  Clicking the Dock icon also toggles the command bar.
- **Voice input:** tap **Left Control** on macOS, or **Left Alt** on Windows (since 0.1.49; Left Ctrl before 0.1.49 — Windows users who upgraded after explicitly choosing a key keep their earlier choice) anywhere to start speaking, or hold it while speaking. Change it in **Settings → Shortcuts → Voice input key** (or by telling OpenSkydive e.g. "change voice key to Right Ctrl"). OpenSkydive supports local voice models (Whisper, SenseVoice, Parakeet)
  downloadable directly in Settings → Voice, plus editable voice vocabulary replacements and optional
  rewrite before sending.
- **Steer or stop a run:** type or speak a new message while a task runs to steer it immediately;
  press `Ctrl+Option+Esc` (macOS) or `Ctrl+Alt+Esc` (Windows) to stop a run at any time.
- **Change shortcuts by typing or speaking:** say e.g. "把语音键改成右 Ctrl", "把打开命令条改成 Alt+空格", "快捷键恢复默认" or "改回去" to undo. The stop shortcut cannot be cleared, and conflicts are rejected with a suggestion.

## Models, vision and deciding agents
<!-- keywords: 模型,视觉,視覺,本地模型,gemini,live,视频流,視訊串流,ollama,lm studio,qwen,claude,antigravity,decider,model,vision,planner,provider,api key,streaming -->

- **Vision and built-in planner:** works with any OpenAI-compatible endpoint with image input —
  local models (Qwen4, Ollama, LM Studio, vLLM, llama.cpp) or hosted gateways, configured in
  Settings → Model.
- **Gemini Live video streaming:** with a Gemini Live model as planner, OpenSkydive streams changed
  frames of the target window (up to 1 fps) directly into the session so the model sees changes live
  without extra screenshot calls.
- **External command-bar decider:** attach Claude Code (`openskydive claude`) on macOS or
  Antigravity (`openskydive antigravity`) on Windows to decide command-bar tasks; the built-in
  planner acts as fallback when no decider is attached.

## In-place settings and interface language
<!-- keywords: 设置,設定,语言,語言,中文,英文,简体,簡體,繁体,繁體,放大,缩小,縮小,输入框,輸入框,程序坞,程式塢,settings,language,resize,bar size,dock,in-place -->

OpenSkydive ships in **English**, **简体中文** and **繁體中文**. You can adjust settings either in
Settings (`openskydive://settings`) or by telling the command bar directly:
- **Open settings:** ask "open OpenSkydive settings" / "打开设置".
- **Change language, Dock icon or voice options in place:** e.g. "把 OpenSkydive 的语言换成中文"
  or "follow system language". On macOS, interface language updates immediately without relaunching;
  on Windows, restart from the tray icon to apply a new language.
- **Resize the command bar:** e.g. "把这个输入框变大/变小一点".
- **Move, lock or reset the command bar:** e.g. "把输入框移到左上角", "锁定当前位置", "解除锁定", "重置居中". Dragging
  also moves it and the place is kept; once locked, dragging does not move it. Settings → General has the
  "Lock position" switch and the "Reset to center" button.

## Version and updates
<!-- keywords: 版本,版本号,版本號,更新,升级,升級,检查更新,檢查更新,最新版,version,update,upgrade,latest,check for updates,release -->

- **Which version is running:** ask the command bar ("你的版本号是多少", "what version are you"): it answers at once.
  Settings shows it too.
- **Is there a newer one:** press **Check for Updates… (检查更新… / 檢查更新…)** in Settings, or in the menu bar
  (macOS) or tray icon (Windows) menu. The command bar itself does not know whether a newer version is out.

## Is OpenSkydive free? Plans, credits and top-ups
<!-- keywords: 免费,免費,收费,收費,付费,付費,要钱,要錢,不是免费,不是免費,价格,價格,多少钱,多少錢,套餐,方案,充值,儲值,额度,額度,积分,點數,试用,試用,本地模型,托管模型,託管模型,订阅,訂閱,free,is it free,price,pricing,cost,plan,plans,credits,top up,top-up,trial,hosted model,local model,subscription,quota,limit -->

**Yes, OpenSkydive itself is free and open source (MIT).** You pay only if you choose OpenSkydive's
hosted models. Everything else costs nothing and needs no account:
- **Local models are free:** point Settings → Model at a model on your own computer (Qwen4, Ollama,
  LM Studio, vLLM, llama.cpp) and the command bar runs entirely on it. Local voice models (Whisper,
  SenseVoice, Parakeet) are free too.
- **Your own agent is free:** connecting Claude Code, Codex, Antigravity or any MCP client is free on
  every plan and uses no credits. So is your own API key for any OpenAI-compatible endpoint (you pay
  that provider, not OpenSkydive).

**What costs credits:** only the hosted Mars models (Mars-1.8 Ember, Mars-2.0 Flare, Mars-2.0 Blaze,
Mars-Live) and Mars Voice, used through an optional MarsDataAI account. New accounts get **2,000 free
credits for 30 days** (the free trial, no payment). Plans (Starter, Pro, Max) each grant credits for 30
days, run 30 days and do not renew; buying again adds the new credits to what is left.

**The credits strip:** when less than half of your plan's credits are left, a strip under the command
bar says how much remains ("45% of credits left") with **Top up** (buys your plan again, or Starter
during the trial, in the browser) and **Plans** (compare every plan). The × hides it until fewer credits
are left. When credits run out, hosted models pause; switch Settings → Model to a local model or your own
key to keep working for free, or top up. Settings → Account shows the plan, credits and end date.

## Platforms and safety defaults
<!-- keywords: 平台,windows,win,macos,mac,linux,安全,浏览器,瀏覽器,终端,終端,密码,密碼,隐私,隱私,platform,safety,security,blocked,browser,terminal,password manager,localhost -->

- **macOS:** native service, MCP endpoint, `OpenSkydiveNative.app` executor, menu-bar app and
  command bar.
- **Windows 10 (19041+) and 11:** desktop app, service, MCP endpoint and Rust `native-win/` executor; classic
  Win32, Explorer and XAML apps run in the background, while Chromium/Electron apps take a brief focus that is handed
  back, or CDP when they expose a debugging port (`docs/windows-executor.md`).
  Command-bar decider uses Antigravity (`openskydive antigravity`).
- **Linux:** planned behind the same executor interface.
- **Safety defaults:**
  - The local service listens only on `127.0.0.1:18790` and refuses browser `Origin` requests.
  - `OPENSKYDIVE_TOKEN` optionally requires a bearer token.
  - Browsers: command-bar tasks can operate them by default. Connected agents (WorkBuddy, Claude Code, any MCP
    client) need "Let connected agents control browsers" turned on once in Settings › Browsers; opening a page with
    a URL or search needs no grant.
  - Password managers and terminals are never controlled.

## Troubleshooting and `openskydive doctor`
<!-- keywords: 排查,故障,报错,報錯,错误,錯誤,不能用,没反应,沒反應,不工作,诊断,診斷,doctor,troubleshoot,error,not working,fix,support,客服 -->

When something does not work as expected:
1. **Run `openskydive doctor`** in Terminal to check the native executor, Accessibility/Screen
   Recording status and the configured vision provider.
2. **Cursor not visible:** remember the virtual cursor only appears during active `act` steps (not
   while idle) and fades after ~3.5 s. Quit and reopen OpenSkydive after granting permissions, make
   sure the desktop app is running when using MCP, and confirm a model or decider is configured.
3. **App did not respond:** a password manager or terminal is never controlled; a browser driven by a connected
   agent needs "Let connected agents control browsers" in Settings › Browsers; some apps need foreground mode (e.g. WeChat on macOS, or Chromium/Electron on
   Windows).
4. **Contact support:** open Help / Support in the app or visit `https://openskydive.bot` and click
   the support chat button, or email `support@openskydive.bot`. Share your OS version, how you
   triggered the task (command bar or which MCP client) and `openskydive doctor` output.
