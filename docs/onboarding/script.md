# Onboarding video script (macOS and Windows)

Script for the first-run onboarding video. Every scene answers a problem users reported under the three
OpenSkydive posts on Douyin (open-source launch, five pointers, Windows launch), 218 comments read on
2026-12-18. The voiceover lines are the video's spoken Chinese copy; scene directions are English.

## 1. What users got stuck on

Counts are comments that raise the problem (one comment can raise two). Wording is paraphrased; no user is
named.

| # | Problem | Comments | Typical wording | Scene that answers it |
|---|---|---|---|---|
| P1 | Does it run on Windows / where is the Windows build | 24 | "只支持 Mac 吗", "win 出来了吗" | A, B-win |
| P2 | Where to download, is this the real repo | 14 | "开源地址在哪", "Github 上 136⭐ 那个吗" | A |
| P3 | Windows installer blocked (unsigned) | 4 | "没签名装不了", "有一步绕不过去", "装了也不行" | B-win |
| P4 | Installed, then cannot open or it crashes | 5 | "配置了就崩溃", "模型没额度后再也打不开了", "折腾 2 小时没用上" | C, D3 |
| P5 | Installed, but what next / how to set up | 9 | "安装好了，需要怎么设置吗", "怎么试用", "用不明白" | C, D |
| P6 | Which model, how to add or edit a provider / third-party API | 12 | "配哪个模型好", "provider 怎么编辑", "DeepSeek 1214 支持吗" | D2 |
| P7 | Voice recognition wrong, cannot switch, Windows speech error | 7 | "语音识别都是错的", "语音模型无法切换", "windows speech unavailable" | D1 |
| P8 | Slow, laggy, wrong order of steps | 11 | "太慢了", "思考 2 分钟没找到网页", "逻辑顺序混乱" | D2, E |
| P9 | System requirements (Intel Mac on macOS 13, Linux, "do I have to change OS") | 5 | "inter 芯片最多到 13", "换系统全部没了吗" | A |
| P10 | Cost and token burn | 10 | "token 爆炸吧", "贵嘛" | D2 |

Out of scope for this video (product backlog, not onboarding): game control, Chrome foreground on Windows,
200 % display scaling filling the context, comparisons with Skydive and Freefall.

## 2. Recording rules

1. Two takes, same structure: macOS (Apple silicon, macOS 14 or later) and Windows 11. Record each on a clean
   machine or user account that has never installed OpenSkydive, so every prompt appears as a new user sees it.
2. Show real screens only. No sped-up footage without an on-screen "2×" label (users asked "为什么要倍速").
3. Each scene ends on a visible result (the app in Applications, a green permission row, a transcript, a
   drawing). A scene with no visible result is re-shot.
4. Subtitles in Simplified Chinese; UI stays in the language the machine ships with.
5. Target length: 3 to 4 minutes per platform; chapters A to E as video chapters.

## 3. Scenes

### A. From the website to the download (P1, P2, P9) · about 25 s

| Shot | On screen | Voiceover |
|---|---|---|
| A1 | Browser, type `openskydive.bot`, home page loads. The site follows the browser language: a Chinese browser opens `/zh-CN/` (or `/zh-TW/`) by itself; the language menu at the top right switches by hand and is remembered. Record in a fresh browser profile (or clear localStorage `lang`) so the automatic switch shows | 「OpenSkydive 只有一个官网：openskydive.bot。页面会按你的浏览器语言自动显示中文，右上角也可以手动切换。」 |
| A2 | The site puts the visitor's system first (Windows: 「下载 Windows 版」 is the dark button, with 「Windows 10 或 11 · 按用户安装，无需管理员权限」 under it); click it. The button points at `openskydive.bot/download/OpenSkydive-Setup.exe` (Mac: `/download/OpenSkydive.dmg`), which sends mainland China visitors to our CDN and everyone else to GitHub Releases. Windows/Chrome: no browser warning (87.5 MB) | 「点下载，网站会自动给你对应系统的安装包，直接从官网下就行，中国大陆也能高速下载。」 |
| A3 | Overlay card added in the edit (not on the site): macOS 14+, Apple silicon or Intel; Windows 10 19041+ / 11, installs per user without administrator rights; Linux planned. The site shows the same facts in one line under the button: Mac 「macOS 14 或更高版本 · 已签名并通过 Apple 公证」, Windows 「Windows 10 或 11 · 按用户安装，无需管理员权限」 | 「Mac 需要 macOS 14 以上；Windows 10、11 都行，不用管理员权限，不用换系统，原来的软件都不受影响。Linux 还在做。」 |
| A4 | GitHub repo `Mars-CRM-Agent/OpenSkydive`, Releases page (the site keeps a link to it as a fallback download) | 「它是开源的，源码在 GitHub 的 Mars-CRM-Agent/OpenSkydive；官网下载不了的时候，Releases 里也能下。」 |

### B-mac. Install on macOS (P4) · about 20 s

| Shot | On screen | Voiceover |
|---|---|---|
| B1 | Open the DMG, drag OpenSkydive into Applications | 「打开 dmg，把 OpenSkydive 拖进"应用程序"。」 |
| B2 | Open it from Applications. macOS still shows its standard "downloaded from the Internet, are you sure you want to open it?" dialog (the app is signed and notarized, so there is no "unidentified developer" block): click 打开 | 「第一次打开，系统会问"是从互联网下载的，确定要打开吗"，点"打开"就行。Mac 版已经签名公证，不会被拦。」 |
| B3 | Menu bar icon appears, onboarding window opens | 「右上角菜单栏出现图标，引导页自动弹出。」 |

### B-win. Install on Windows (P1, P3) · about 30 s

| Shot | On screen | Voiceover |
|---|---|---|
| B1 | Run OpenSkydive-Setup.exe (from the browser's download list or the Downloads folder) | 「双击 OpenSkydive-Setup.exe。」 |
| B2 | SmartScreen 「Windows 已保护你的电脑」 (v0.1.5 installer unsigned, 发行者: 发布者未知): click 「更多信息」, then 「仍要运行」. No UAC prompt follows (per-user install). Keep this shot while `windows.signed` is false | 「如果弹出"Windows 已保护你的电脑"，点"更多信息"，再点"仍要运行"。这一步是很多人卡住的地方。不需要管理员密码。」 |
| B2b | Installer: language 「简体中文」 → 确定; 「选择附加任务」: 「登录时启动 OpenSkydive」 is ticked, tick 「创建桌面快捷方式」 too; 下一步 → 安装 (about 15 s) → 「完成 OpenSkydive 安装向导」 with 「打开 OpenSkydive」 ticked → 完成 | 「安装向导一路下一步，建议勾上"创建桌面快捷方式"，以后在桌面就能找到它。」 |
| B3 | The onboarding window opens at once; the tray icon sits in the taskbar overflow (^) | 「装完自动打开引导；托盘图标在右下角的 ^ 里面。」 |

### C. Out-of-the-box onboarding, 5 pages (P4, P5, P6, P7) · about 90 s

Since v0.1.13 both platforms open a 5-page onboarding (founder 2026-12-18): welcome, sign-in with the free trial,
permissions or environment check, a first voice task, shortcuts. Sign-in, the hosted model and Mars Voice are set up
here, so scene D no longer shows a sign-in. Labels below are the zh-Hans UI (app/Sources/OpenSkydive/Onboarding*.swift,
app-win the same words). Voiceover ids: 口播稿 ON1 to ON8.

Since 2026-12-21 (founder) the onboarding has 6 pages: after the welcome page the user picks an edition, 便捷版
(Convenient: sign in, hosted model) or 极客版 (Geek: a local model or relay the user deploys and connects). The third
page follows the pick: the sign-in page, or "接入你自己的模型" with the steps, Settings › Model and the guide. "‹ 返回"
at the top left goes one page back on every page after the first, so the edition can be picked again. The shots below
follow the Convenient path.

| Shot | On screen | Voiceover |
|---|---|---|
| ON1 | Page 1 「琐事交给它」 (Mac and Windows): 「说出或输入一项任务…」 → 「开始体验」 | 「第一次打开，会带你走五步引导，点"开始体验"。」 |
| ON2 | Page 2 「登录即享免费体验」: 「新账号自动到账」 card (2,000 积分, 30 天) → 「登录并开始免费试用」. The default browser opens the connect page → 连接; the window shows 「已登录」, 「开箱即用托管模型（Mars-2.0 Flare）」 and 「内置 Mars Voice 云端语音」. While waiting, v0.1.13 reads 「在 marsdata.ai 确认授权后…」 (blur it, or shoot on the release with e65872b). macOS v0.1.13: 「打开 OpenSkydive」 on the connected page opens Settings over the onboarding (#24); close Settings, or cut it | 「点"登录并开始免费试用"，在浏览器里确认一下。新账号送 2000 积分，30 天内能用，不用付款，也不用填任何 key。」 |
| ON3 | Page 2 after sign-in: 「托管模型与 Mars Voice 已就绪…」 → 「继续」 | 「回来就显示已登录，托管模型和 Mars 语音都准备好了，点继续。」 |
| ON4 | Page 3 「给 OpenSkydive 搭把手」. macOS: three rows (屏幕录制, 辅助功能, 麦克风) each 「去授权」; if OpenSkydive is missing from the System Settings list drag the tile (「把这个图块拖进去。」) and switch it on; all rows 「已授权」. No stray 录屏 panel since v0.1.9 (#15). Windows: microphone and environment checks all 「就绪」 → 继续 | Mac 「第三步授权：屏幕录制、辅助功能、麦克风，点"去授权"；列表里没有 OpenSkydive，就把引导里的图块拖进去，再打开开关。」 Windows 「第三步检查麦克风和运行环境，Windows 不用额外授权，都显示就绪就继续。」 |
| ON5 | Page 4 「用语音完成第一个任务」: click 「点击开始说话」, say 「打开计算器，算一下 128 乘以 36」; 「正在聆听…」 → it sends after a pause (12 s of silence stops the mic) → Calculator shows 4608 → 「第一个任务已完成！」. The VM has no microphone: use 「试跑」 next to the example (typed run) and say so in the caption | 「第四步，用语音完成第一个任务。点麦克风，照着左边的示范说一句，比如：打开计算器，算一下 128 乘以 36。说完停一下就会自动发送。」 |
| ON6 | Same page: the 「试跑」 buttons and 「跳过示范」; on macOS 26 the first task may raise the system prompt to allow OpenSkydiveNative to bypass the window picker: click Allow | 「没有麦克风，点示范旁边的"试跑"，用文字也一样。」 Mac 「第一次干活时，系统可能会问是否允许它绕过窗口选择器，点允许。」 |
| ON7 | Page 5 「随时随地唤起它」: command bar key, Left Control/Ctrl talk, stop key → 「开始使用 OpenSkydive」; below it 「高级：接入你自己的 MCP Agent（Claude Code、Codex、Antigravity）›」 | Mac/Windows key line as in 口播稿 ON7-M / ON7-W; then 「点"开始使用 OpenSkydive"。想接入自己的 Claude Code 或 Codex，下面有个高级入口。」 |
| ON8 | Recovery: macOS `openskydive://permissions` reopens the permissions page; Windows tray 「运行环境…」 (reopens the page-3 checks), and the tray menu (打开命令栏, 停止, 运行环境…, 新功能, 设置…, 联系客服…, 检查更新…; v0.1.13 names qwen4 in the first line, #23) | Mac 「以后权限出问题，在浏览器输入 openskydive://permissions 就能回到这一页。」 Windows 「托盘菜单里能打开设置、检查更新，也能直接联系我们。」 |

### D. Voice model, vision model, first run (P5 to P8, P10) · about 70 s

D1. Voice (P7)

| Shot | On screen | Voiceover |
|---|---|---|
| D1a | Settings (gear on the command bar, or tray 设置…) > 语音 > 「语音模型」 cards with filters 全部/在线/本地/API 密钥/快速/准确/标点. macOS: Apple dictation (built in), Mars Voice, Doubao 2.0, local models. Windows: X-ASR 中英双语 (本地, 134 MB), Windows 语音识别 (Windows 内置, 使用中 by default), Mars 语音 (套餐自带, 登录), 豆包流式语音识别 2.0 (中文首选, 设置), then local SenseVoice Small (中文最准), Whisper, Parakeet, Zipformer. After sign-in Mars Voice is picked automatically | 「设置里的"语音"页可以换语音模型。点一张卡片就切换，显示"使用中"就是当前在用的。登录以后会自动用上 Mars 语音。」 |
| D1b | Scroll to the end: 「词库」 field (comma- or newline-separated, also "heard => meant"); type e.g. `OpenSkydive, 鹈鹕, 剪映` | 「说中文推荐 Mars 语音或豆包；常用的专有名词加进词库，识别会准很多。」 |
| D1c | Windows: if the bar says Windows speech needs 在线语音识别, open Windows 设置 › 隐私和安全性 › 语音 and switch 「在线语音识别」 on, or pick another voice model. The Windows Settings sidebar shows the Microsoft account name and e-mail: blur it | 「Windows 上如果提示语音不可用，到系统设置的"隐私和安全性 > 语音"打开在线语音识别，或者直接换一个语音模型。」 |
| D1d | No microphone: type in the command bar instead | 「没有麦克风也没关系，指令栏直接打字。」 |

D2. Model settings (P6, P8, P10). Sign-in and the hosted default (Mars-2.0 Flare) are shown in ON2-ON3; D2 covers your own API, live video and speed.

| Shot | On screen | Voiceover |
|---|---|---|
| D2c | Option 2: 「添加提供方」 adds `provider-2`; fill 接口地址 (Base URL), 模型名称, 坐标约定, API key; 「保存并重启服务」. v0.1.5 has only 「API Key 环境变量」 (the name of an environment variable, not the key itself); v0.1.6 adds the row 「API Key」 with the placeholder 「粘贴 Key」 (stored in Windows Credential Manager / macOS Keychain, never written to the config file; #11). Show this shot on v0.1.6 or later | 「自己有 API 的话点"添加提供方"，填地址、模型名和 key，点保存并重启服务。模型必须能看图片，纯文本模型用不了。」 |
| D2L1 | Option 3, live video (founder 2026-12-18: the brief's 「视频模型」 is Gemini Live; needs the release after v0.1.9 with 87846ca). 设置 > 模型 > section 「实时视频」 (zh-Hant 「即時影像」, en "Live video"): switch 「实时视频（Gemini Live）」 on, paste a key into 「Gemini API 密钥」 (placeholder 「粘贴 Key」; after saving it reads "Saved in the Keychain · paste to replace", Windows: Credential Manager), 「实时模型」 stays `gemini-3.1-flash-live-preview`, then 「保存并重启服务」. Without a key a red line says 「请粘贴 Gemini API 密钥后再使用实时视频。」. Never show the key itself: paste with the field masked or blur it | 「想让它边看边做，就打开实时视频：在"模型"页打开"实时视频（Gemini Live）"，粘贴你的 Gemini API 密钥，点保存并重启服务。」 |
| D2L2 | The command bar's agent capsule now reads 「智能体 · gemini-3.1-f…-preview · 流式」 with a waveform icon (zh-Hant 串流); hold it 2 s. Linger on the pane footer 「…每秒最多 1 帧。无论是否登录，Google 都按帧向你的密钥计费。」 | 「打开以后指令栏会显示"流式"，它会像看视频一样，实时看着正在操作的窗口。注意，Google 按画面帧向你的密钥计费。」 |
| D2e | 模型 > 智能体 > 「模型速度」 (v0.1.5 shows the raw value `balanced`, #11) | 「嫌慢就把模型速度调快；一个任务只调用一次模型，不是每点一下都烧 token。」 |

D3. First run and recovery (P4, P5)

| Shot | On screen | Voiceover |
|---|---|---|
| D3a | ⌃Space (Windows: Ctrl+Alt+Space; Ctrl+N starts a new task when the bar offers 「继续上一个任务」), type 「打开计算器，算 1024 乘 1024」, Enter. Start with Calculator closed: the run opens it. Windows v0.1.12 with live video on: Calculator opened by itself and showed 1,048,576 with the float 「1024 乘 1024 的结果是 1,048,576。」 about 11 s after Enter (founder 2026-12-18: the voiceover says 1024 × 1024, so the shot must too) | 「按 Control 加空格（Windows 是 Ctrl+Alt+空格），说一句或者打一句，回车。先拿计算器试试：打开计算器，算 1024 乘 1024。」 |
| D3b | macOS menu bar: "Service running"; Windows tray menu 「服务：运行中（应用托管）」; Settings > 服务 | 「菜单栏或托盘里显示"服务运行中"就是正常的。」 |
| D3c | Recovery card: model out of quota or wrong key → Settings > Model, switch provider, "Save and restart service" | 「模型没额度或者 key 填错导致用不了，不用重装，换一个模型、保存并重启服务就恢复了。」 |
| D3d | D3a is shot with live video on (the capsule shows 流式). Before E: 设置 > 模型 > switch 「实时视频（Gemini Live）」 off, 「保存并重启服务」; the capsule returns to the hosted model. Reason (measured 2026-12-18, 4 Mac runs): with Gemini Live as planner the Notes pelican was unreliable (1 crude drawing, 1 empty note reported as done, 1 hang, 1 honest failure), while the hosted model draws it reliably | 「实时视频适合要边看边判断的任务；画画这种精细活，关掉它、用托管模型更稳。」 |

### E. The pelican on a bicycle (P8) · about 40 s

| Shot | On screen | Voiceover |
|---|---|---|
| E1 | macOS: Notes main window visible, pointer on the main display, command bar empty. Notes drawing needs iCloud notes: in a machine without an Apple ID 「添加速绘」 is disabled, Freeform has no pen and Preview's sketch snaps strokes to shapes, so the Mac E chapter is shot on an iCloud-signed Mac (decided 2026-12-18: the MBP, Notes privacy guard on) while A–D come from the clean VM. Windows: nothing open, Paint not running | 「最后来个经典测试。」 |
| E2 | ⌃Space, say or type 「打开备忘录，画一个鹈鹕骑自行车」 (Windows: Ctrl+Alt+Space, Ctrl+N, 「打开画图，画一个鹈鹕骑自行车」); planner Mars-2.0 Flare | 「说：打开备忘录，画一个鹈鹕骑自行车。」（Windows：「打开画图，画一个鹈鹕骑自行车。」） |
| E3 | Real-time footage of the pointer drawing; keep the timer visible. Since 0.1.14 (fefb106) drawing runs plan at reasoning high on Flare: on the ROG (v0.1.14 take) about 112 s from Enter to the final reply: Paint after about 4 s, planning about 56 s, drawing about 50 s (double tyres, hubs, eye, feathers, speed lines). Show the planning span as a jump cut with the caption 「思考约 55 秒（已跳过）」, never sped up; everything else at real speed. Windows: Paint opens by itself, then wheels, frame and the pelican; final float 「已在画图（Paint）中画好了鹈鹕骑自行车的简笔画。」 | 「它自己打开画图、拿起画笔开始画。」 |
| E4 | Finished drawing, hold 2 s; end card: openskydive.bot, GitHub, feedback inside the app | 「画完了。下载地址 openskydive.bot，遇到问题在应用里直接反馈，我们会马上修。」 |

## 4. Checks before recording

1. The download button on openskydive.bot serves the newest release for both systems.
2. Windows installer signing state (`node bin/release.js status`): keep or cut shot B-win B2 accordingly.
3. The voice model cards and the Model page match the shipped build (labels above are from `app/Sources`).
4. Pelican take traps on macOS: Notes main window visible (a hidden Notes opens a single-note window), command bar
   cleared of the previous task, pointer on the display that should show the bar, screen unlocked.
5. Windows clean state on a shared PC: no second user session can run beside the console user, so uninstall
   OpenSkydive, move `%APPDATA%\OpenSkydive` and `%LOCALAPPDATA%\OpenSkydive` aside, free port 18790 (any other
   OpenSkydive service), delete old `OpenSkydive-Setup*.exe` downloads (a re-run of an allowed file skips SmartScreen),
   and use a fresh browser profile. Restore everything afterwards.
6. Windows privacy: close or end `WWAHost.exe` before a take (a Microsoft-account verify dialog with a personal e-mail
   pops over Paint), and blur the account name in Windows Settings shots.
7. The planner: signed in with no other step, `/health` `decider.provider` reads `openskydive-cloud` (Mars-2.0 Flare).
   No pick is needed since 2026-12-18: the server default is Flare. A machine that stored an earlier pick keeps it, so
   on a reused machine check that the capsule reads 「Mars-2.0 Flare」 before D3 and E.
