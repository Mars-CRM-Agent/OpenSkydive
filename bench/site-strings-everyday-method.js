// Method text of the everyday-tasks benchmark (test conditions, retake rules, discarded-take reasons, reproduce),
// per site language, for bench/site-everyday-page.js. Drafted with the recording tab (b46914ea).
export const METHOD = {
  "en": {
    "conditions": "Test conditions",
    "condRows": {
      "machine": "Machine",
      "macos": "macOS",
      "region": "Recorded region",
      "clean": "Clean frame",
      "timeout": "Time limit",
      "readback": "Readback",
      "time": "Time"
    },
    "condValues": {
      "region": "An 800 × 1340-point region at the top centre of the main display, 2× pixels, 30 fps; the task's windows are parked inside it. After timing ends (once readback passes), the harness may bring the result window forward so the tail of the recording shows it clearly.",
      "clean": "Unrelated apps hidden, appearance Dark unless the task sets it, keyboard input source ABC, pointer outside the region. Personal text found by accessibility is blacked out while recording; text found later by OCR is blurred in the published videos.",
      "timeout": "180 s per take.",
      "readback": "Each task's own check of the app state, every 250 ms, until it passes, 180 s pass, or 10 s after the tool says it is done. A tool's own answer never counts.",
      "time": "From t0 (the instruction given) to the start of the readback that passed."
    },
    "retest": "Retake rules",
    "rules": [
      "One kept take per tool per task per round. A fair failure is never retried: the take that ran is the result. When a round records a task several times (OpenSkydive's newest round), every take is kept and the median one is shown and counted, never the fastest.",
      "A take is discarded and recorded again only when the test harness broke it: another window in the region, a system dialog, a locked screen, a prompt that did not reach the tool, a usage pause, a setup error on our side, or a voice command from someone at the Mac that replaced the run. Every discarded take stays in the data with its reason category (table below).",
      "A take that showed personal data is discarded and not published.",
      "OpenSkydive is fixed between rounds with generic changes only (no task names, files or per-app playbooks in the product) and every round re-records all ten tasks on one build. All fixes are public commits.",
      "Skydive and Freefall keep their first recorded round; their versions are the ones they ran then."
    ],
    "discarded": "Discarded takes",
    "discardedSub": "Takes thrown away under the rules above, by tool and reason. Recorded = a video existed before it was discarded.",
    "thWhy": "Reason",
    "thCount": "Takes",
    "why": {
      "stray_window": "Another window or dialog in the region",
      "input": "Instruction did not reach the tool",
      "setup": "Our setup error",
      "usage_pause": "Tool paused for usage",
      "screen_locked": "Screen locked",
      "privacy": "Personal data on screen",
      "voice": "A voice command replaced the run",
      "harness": "Other harness fault"
    },
    "reproduce": "Reproduce",
    "r1": "Needs macOS with OpenSkydive installed and granted; Skydive and Freefall installed for their takes. Each take waits in the host-wide live queue.",
    "r2": "Summarise the rounds and write these pages:",
    "recorded": "Recorded"
  },
  "zh-CN": {
    "conditions": "测试条件",
    "condRows": {
      "machine": "机器",
      "macos": "macOS",
      "region": "录制区域",
      "clean": "干净画面",
      "timeout": "时间上限",
      "readback": "读回判定",
      "time": "计时"
    },
    "condValues": {
      "region": "主屏幕顶部居中 800 × 1340 点的区域，2 倍像素，30 帧/秒；任务窗口都放在这个区域里。计时结束后（读回通过后），测试脚本会把结果窗口调到前面，确保结尾画面能看清结果。",
      "clean": "无关应用隐藏；外观为深色（任务本身要改外观的除外）；输入法为 ABC；指针放在区域外。录制时用辅助功能找到的个人文字会被涂黑；之后用文字识别找到的会在公开视频里模糊处理。",
      "timeout": "每次 180 秒。",
      "readback": "每项任务自己检查应用状态，每 250 毫秒一次，直到通过、满 180 秒，或工具说完成后再过 10 秒。工具自己的回答从不算数。",
      "time": "从 t0（下达指令）到通过的那次读回开始。"
    },
    "retest": "重录规则",
    "rules": [
      "每轮每个工具每项任务只保留一次录像。正常失败从不重试：跑了哪次，结果就是哪次。某一轮把一项任务录多次时（OpenSkydive 最新一轮），每次都保留，展示并计分的是中位数那次，从不取最快一次。",
      "只有测试工具本身出问题时才作废重录：区域里出现别的窗口、系统弹窗、锁屏、指令没送到工具、工具因用量暂停、我们这边的准备出错，或者有人对着 Mac 说的语音指令顶替了正在跑的任务。每次作废都留在数据里，并注明原因类别（见下表）。",
      "录到个人信息的录像作废，不公开。",
      "两轮之间只用通用修复改进 OpenSkydive（产品里不写任务名、文件名或针对某个应用的步骤），每轮都用同一个构建重录全部十项。所有修复都是公开提交。",
      "Skydive 和 Freefall 保留第一轮录像，版本是当时运行的版本。"
    ],
    "discarded": "作废的录像",
    "discardedSub": "按上面的规则作废的录像，按工具和原因统计。“已录制”表示作废前已有视频。",
    "thWhy": "原因",
    "thCount": "次数",
    "why": {
      "stray_window": "区域里出现别的窗口或弹窗",
      "input": "指令没有送到工具",
      "setup": "我们的准备出错",
      "usage_pause": "工具因用量暂停",
      "screen_locked": "屏幕锁定",
      "privacy": "画面出现个人信息",
      "voice": "语音指令顶替了任务",
      "harness": "其他测试工具故障"
    },
    "reproduce": "复现",
    "r1": "需要装好并授权 OpenSkydive 的 macOS；录 Skydive 和 Freefall 时需要装好它们。每次录制都在本机统一的实时测试队列里排队。",
    "r2": "汇总各轮并生成本页：",
    "recorded": "已录制"
  },
  "zh-TW": {
    "conditions": "測試條件",
    "condRows": {
      "machine": "機器",
      "macos": "macOS",
      "region": "錄製區域",
      "clean": "乾淨畫面",
      "timeout": "時間上限",
      "readback": "讀回判定",
      "time": "計時"
    },
    "condValues": {
      "region": "主螢幕頂部置中 800 × 1340 點的區域，2 倍像素，30 fps；任務視窗都放在這個區域裡。計時結束後（讀回通過後），測試腳本會把結果視窗帶到前景，確保結尾畫面能看清結果。",
      "clean": "無關 App 隱藏；外觀為深色（任務本身要改外觀者除外）；輸入法為 ABC；指標放在區域外。錄製時以輔助使用找到的個人文字會塗黑；之後以文字辨識找到的會在公開影片中模糊處理。",
      "timeout": "每次 180 秒。",
      "readback": "每項任務自行檢查 App 狀態，每 250 毫秒一次，直到通過、滿 180 秒，或工具表示完成後再過 10 秒。工具自己的回答從不算數。",
      "time": "從 t0（下達指令）到通過的那次讀回開始。"
    },
    "retest": "重錄規則",
    "rules": [
      "每輪每個工具每項任務只保留一次錄影。正常失敗從不重試：跑了哪次，結果就是哪次。某一輪把一項任務錄多次時（OpenSkydive 最新一輪），每次都保留，展示並計分的是中位數那次，從不取最快一次。",
      "只有測試工具本身出問題時才作廢重錄：區域裡出現其他視窗、系統對話框、螢幕鎖定、指令沒送到工具、工具因用量暫停、我們這邊的準備出錯，或有人對著 Mac 說的語音指令取代了正在執行的任務。每次作廢都留在資料裡，並註明原因類別（見下表）。",
      "錄到個人資料的錄影作廢，不公開。",
      "兩輪之間只以通用修正改進 OpenSkydive（產品裡不寫任務名稱、檔名或針對某個 App 的步驟），每輪都以同一個版本重錄全部十項。所有修正都是公開提交。",
      "Skydive 與 Freefall 保留第一輪錄影，版本是當時執行的版本。"
    ],
    "discarded": "作廢的錄影",
    "discardedSub": "依上述規則作廢的錄影，按工具與原因統計。「已錄製」表示作廢前已有影片。",
    "thWhy": "原因",
    "thCount": "次數",
    "why": {
      "stray_window": "區域裡出現其他視窗或對話框",
      "input": "指令沒有送到工具",
      "setup": "我們的準備出錯",
      "usage_pause": "工具因用量暫停",
      "screen_locked": "螢幕鎖定",
      "privacy": "畫面出現個人資料",
      "voice": "語音指令取代了任務",
      "harness": "其他測試工具故障"
    },
    "reproduce": "重現",
    "r1": "需要已安裝並授權 OpenSkydive 的 macOS；錄 Skydive 與 Freefall 時需安裝它們。每次錄製都在本機統一的即時測試佇列中排隊。",
    "r2": "彙整各輪並產生本頁：",
    "recorded": "已錄製"
  },
};
