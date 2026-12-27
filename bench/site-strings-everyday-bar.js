// Text of the everyday benchmark once bench/everyday-bar.js has applied round 11 (OpenSkydive v0.1.59 with its
// command bar on screen; Skydive and Freefall re-recorded or re-judged). It overrides the lines of
// bench/site-strings-everyday*.js that state totals, dates or the video basis. Every number, version and date comes
// from m.bar (bench/everyday-bar.js); nothing here states a result.
const ver = (v) => String(v).split(" ")[0];
const listEN = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const span = (ds) => [...new Set(ds)].sort().reduce((a, d, i, all) => (i ? a : all.length > 1 ? `${all[0]} – ${all.at(-1)}` : all[0]), "");
const tools = (b, f) => b.tools.map(f);
const older = (s) => s.older_video;
const build = (b, word, shown, p = "()") => `${word} ${b.build}${p === "()" ? " " : ""}${p[0]}${shown} ${b.label}${p[1]}`;

const EN = {
  sentence: (m) => `On ${m.n} everyday macOS tasks, each given to each tool with the same instruction and judged by an independent readback plus the recording (the result has to be on screen and exactly as asked; 180 s cap): ${tools(m.bar, (t) => `${t.name} v${ver(t.version)} passed ${t.passes}/${t.total} (recorded ${t.date})`).join(", ")}. ${m.bar.older.length} task videos (${listEN(m.bar.older.map((x) => x.name))}) still show an older recording, where OpenSkydive ${build(m.bar.olderOsd, "build", "labelled")} passed on ${m.bar.olderOsd.date}; its v${ver(m.bar.tools[0].version)} retake of those tasks did not pass and is being fixed. The earlier basis, no longer counted: ${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal} (${t.oldDates})`).join(", ")}.`,
  description: (m) => `Recorded benchmark: the same instruction for 10 everyday macOS tasks given to OpenSkydive, Skydive (ChatGPT app) and Freefall, pass by independent readback and the recording. ${tools(m.bar, (t) => `${t.name} v${ver(t.version)} ${t.passes}/${t.total}`).join(", ")}. Videos, method and JSON.`,
  lede: "Ten tasks people show computer-use agents doing on a Mac. Each tool got the same instruction on camera. A separate check of the app state, and the recording itself, decided pass or fail. Every result lists the version and date it was recorded with.",
  matrixSub: "PASS or FAIL, seconds from the end of the instruction to the first passing readback (for a FAIL: when the take ended), and the version and date of the take. For OpenSkydive, the median of its takes in its newest round. Each task links to its page with the video.",
  slowNotice: "Skydive's takes were recorded on our Mac with Stage Manager on and a slow network, so its times run long: they are not a speed comparison.",
  demosSub: "One real run per tool, side by side at real speed. Seven videos are the newest takes; three (marked) still show an older recording. Videos load and play while on screen and pause when scrolled away. The whole-pane blur in the Skydive column is ours: it hides private file names and windows on the recording Mac; times and results are unchanged.",
  olderTag: "older video",
  cellMeta: (r) => `v${ver(r.version)} · ${r.recorded_at.slice(0, 10)}`,
  olderVideo: (s) => `This video is an older recording: ${older(s).map((r) => `${r.name} ${r.osd ? build(r, "build", "labelled") : `v${ver(r.version)}`} (${r.date}, ${r.pass ? "PASS" : "FAIL"} ${r.time_label})`).join(", ")}. OpenSkydive v${ver(s.newOsd.version)} was recorded again on ${s.newOsd.date} and did not pass; a fix is in progress. The results listed for this task are the new ones.`,
  reason: (r) => (r.rejudged ? `FAIL on video: the readback ${r.rejudged === "recorded PASS" ? "passed" : "failed"}, but the recording does not show the result exactly as asked.` : `${r.pass ? "PASS" : "FAIL"}: readback and recording.`) + (r.readback ? ` Readback: ${r.readback}` : ""),
  l: (m) => [
    `One kept take per tool and task: OpenSkydive's is the median of ${m.osdReps} takes; Skydive's and Freefall's are the clearest of up to three. Read the matrix as ten recorded examples, not as rates.`,
    `Takes were recorded on ${span(m.bar.tools.map((t) => t.date))}; model and app versions are listed per take. ${m.bar.older.length} videos still show an older recording (${m.bar.olderOsd.date} for OpenSkydive), so for those three the video and the listed result come from different takes.`,
    "The input routes differ: Skydive heard a synthetic voice, Freefall and OpenSkydive got text. A voice route can lose punctuation (see rename-files).",
    "Freefall ran with confirmations off: it went on where it would have asked a person.",
    "The tasks follow what OpenAI and the press showed for Skydive at its launch (December 2026), not usage data.",
  ],
  readme: {
    intro: (page, json) => `The [everyday benchmark on openskydive.bot](${page}) gives ten tasks people use to show off computer-use agents to three tools: OpenSkydive, Skydive (the computer use in OpenAI's ChatGPT app) and Freefall. Each tool got the same one-sentence instruction on camera. An independent readback of the app's state, checked against the recording, decided pass or fail, never the tool's own answer (180 s cap). Every result lists its version and recording date; every figure comes from [everyday.json](${json}).`,
    ranked: (m) => `${tools(m.bar, (t) => `**${t.name}** v${ver(t.version)}: ${t.passes}/${t.total} passed (${t.date})`).join(" · ")}\n\n${m.bar.older.length} of the GIFs below (${listEN(m.bar.older.map((x) => x.name))}) still show an older recording, where OpenSkydive ${build(m.bar.olderOsd, "build", "labelled")} passed on ${m.bar.olderOsd.date}; v${ver(m.bar.tools[0].version)} did not pass them on ${m.bar.tools[0].date} and a fix is in progress. Earlier basis, no longer counted: ${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal} (${t.oldDates})`).join(" · ")}.`,
    gifs: "Each run below is a GIF of the real side-by-side recording, started together at the instruction, at real speed until the slowest tool finished or 45 s, then the last frame with every tool's final result holds for 5 s before the GIF starts again. Click a GIF for the task page; **HD video** opens the full-length recording. The whole-pane blur in the Skydive column is ours: it hides private file names and windows on the recording Mac; times and results are unchanged.",
    older: (s) => `⚠️ Older recording, not the result in the table: ${older(s).map((r) => `${r.name} ${r.osd ? build(r, "build", "labelled") : `v${ver(r.version)}`} ${r.date} ${r.pass ? "✅" : "❌"} ${r.time_label}`).join(" · ")}. OpenSkydive v${ver(s.newOsd.version)} (${s.newOsd.date}) did not pass; being fixed.`,
  },
};

const CN = {
  sentence: (m) => `在 ${m.n} 个日常 macOS 任务上，每个工具用同一句指令运行，以独立读回加录像判定（结果必须在画面上看得见、且和指令完全一致；上限 180 秒）：${tools(m.bar, (t) => `${t.name} v${ver(t.version)} 通过 ${t.passes}/${t.total}（${t.date} 录制）`).join("，")}。其中 ${m.bar.older.length} 个任务（${m.bar.older.map((x) => x.name).join("、")}）的视频仍是旧录像：OpenSkydive ${build(m.bar.olderOsd, "构建", "视频里标为", "（）")}在 ${m.bar.olderOsd.date} 通过；v${ver(m.bar.tools[0].version)} 重录这三项没有通过，正在修。旧口径（不再计入）：${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal}（${t.oldDates}）`).join("，")}。`,
  description: (m) => `录屏横测：10 个日常 macOS 任务，同一句指令交给 OpenSkydive、Skydive（ChatGPT App）和 Freefall，以独立读回和录像判定。${tools(m.bar, (t) => `${t.name} v${ver(t.version)} ${t.passes}/${t.total}`).join("，")}。含视频、方法和 JSON。`,
  lede: "十个人们常拿来展示电脑操作 agent 的 Mac 任务。每个工具收到同一句指令并录屏；是否通过由独立程序读回 App 状态、并对照录像判断。每条结果都写明录制时的版本和日期。",
  matrixSub: "通过或失败、从指令结束到第一次读回通过的秒数（失败时为这次运行结束的时间），以及这次录制的版本和日期。OpenSkydive 取最新一轮多次录制的中位数那次。点任务名打开带视频的任务页。",
  slowNotice: "Skydive 的录像是在我们的电脑上录的，当时开着台前调度、网络较慢，Skydive 用时偏长，不作速度对比。",
  demosSub: "每个工具一次真实运行，原速并排播放。七个视频是最新录像；三个（已标注）仍是旧录像。视频滚到屏幕内自动加载播放，滚出后暂停。Skydive 一栏里的整栏模糊是我们加的，用来遮住录制电脑上的私人文件名和窗口；计时和结果没有改动。",
  olderTag: "旧录像",
  cellMeta: (r) => `v${ver(r.version)} · ${r.recorded_at.slice(0, 10)}`,
  olderVideo: (s) => `这段视频是旧录像：${older(s).map((r) => `${r.name} ${r.osd ? build(r, "构建", "视频里标为", "（）") : `v${ver(r.version)}`}（${r.date}，${r.pass ? "通过" : "失败"} ${r.time_label.replace(/ s\b/, " 秒")}）`).join("，")}。OpenSkydive v${ver(s.newOsd.version)} 于 ${s.newOsd.date} 重录，没有通过，正在修。本任务列出的结果是新录像的结果。`,
  reason: (r) => (r.rejudged ? `按录像判为失败：读回${r.rejudged === "recorded PASS" ? "通过" : "失败"}，但录像里的结果和指令不完全一致或看不见。` : `${r.pass ? "通过" : "失败"}：读回和录像一致。`) + (r.readback ? ` 读回：${r.readback}` : ""),
  l: (m) => [
    `每个工具每项保留一条录像：OpenSkydive 取 ${m.osdReps} 次中的中位数那次；Skydive 和 Freefall 取最多三次中画面最清楚的一次。请把结果看作十个录下来的例子，而不是成功率。`,
    `录制时间 ${span(m.bar.tools.map((t) => t.date))}，各条的模型和 App 版本单独列出。有 ${m.bar.older.length} 个视频仍是旧录像（OpenSkydive 为 ${m.bar.olderOsd.date}），这三项的视频和列出的结果来自不同的录制。`,
    "输入方式不同：Skydive 听合成语音，Freefall 和 OpenSkydive 收文字。语音可能丢标点（见批量重命名）。",
    "Freefall 关闭了确认：本该请人确认的地方它直接继续。",
    "任务参照 OpenAI 和媒体在 Skydive 发布时（2026 年 12 月）展示的例子，不是使用数据。",
  ],
  readme: {
    intro: (page, json) => `[openskydive.bot 上的日常任务横测](${page})：十个人们常拿来展示电脑操作 agent 的任务，交给三个工具：OpenSkydive、Skydive（OpenAI ChatGPT App 里的电脑操作）和 Freefall。每个工具收到同一句指令并录屏；是否通过由独立程序读回 App 的状态、并对照录像判断，工具自己说完成不算（上限 180 秒）。每条结果都写明版本和录制日期，所有数字都来自 [everyday.json](${json})。`,
    ranked: (m) => `${tools(m.bar, (t) => `**${t.name}** v${ver(t.version)}：通过 ${t.passes}/${t.total}（${t.date}）`).join(" · ")}\n\n下面有 ${m.bar.older.length} 张动图（${m.bar.older.map((x) => x.name).join("、")}）仍是旧录像：OpenSkydive ${build(m.bar.olderOsd, "构建", "视频里标为", "（）")}在 ${m.bar.olderOsd.date} 通过；v${ver(m.bar.tools[0].version)} 在 ${m.bar.tools[0].date} 重录没有通过，正在修。旧口径（不再计入）：${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal}（${t.oldDates}）`).join(" · ")}。`,
    gifs: "下面每一项都是真实并排录屏转成的 GIF，三个工具从指令结束同时开始，原速播放到最慢的工具完成或 45 秒，然后在显示全部结果的最后一帧停 5 秒，再从头循环。点 GIF 打开任务页；**高清视频**是完整时长的录屏。Skydive 一栏里的整栏模糊是我们加的，用来遮住录制电脑上的私人文件名和窗口；计时和结果没有改动。",
    older: (s) => `⚠️ 旧录像，不是表中的结果：${older(s).map((r) => `${r.name} ${r.osd ? build(r, "构建", "视频里标为", "（）") : `v${ver(r.version)} `}${r.date} ${r.pass ? "✅" : "❌"} ${r.time_label.replace(/ s\b/, " 秒")}`).join(" · ")}。OpenSkydive v${ver(s.newOsd.version)}（${s.newOsd.date}）重录没有通过，正在修。`,
  },
};

const TW = {
  sentence: (m) => `在 ${m.n} 個日常 macOS 任務上，每個工具用同一句指令執行，以獨立讀回加錄影判定（結果必須在畫面上看得到、且與指令完全一致；上限 180 秒）：${tools(m.bar, (t) => `${t.name} v${ver(t.version)} 通過 ${t.passes}/${t.total}（${t.date} 錄製）`).join("，")}。其中 ${m.bar.older.length} 個任務（${m.bar.older.map((x) => x.name).join("、")}）的影片仍是舊錄影：OpenSkydive ${build(m.bar.olderOsd, "組建", "影片裡標為", "（）")}在 ${m.bar.olderOsd.date} 通過；v${ver(m.bar.tools[0].version)} 重錄這三項沒有通過，正在修正。舊口徑（不再計入）：${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal}（${t.oldDates}）`).join("，")}。`,
  description: (m) => `錄影評測：10 個日常 macOS 任務，同一句指令交給 OpenSkydive、Skydive（ChatGPT App）與 Freefall，以獨立讀回與錄影判定。${tools(m.bar, (t) => `${t.name} v${ver(t.version)} ${t.passes}/${t.total}`).join("，")}。含影片、方法與 JSON。`,
  lede: "十個大家常拿來展示電腦操作 agent 的 Mac 任務。每個工具收到同一句指令並錄影；是否通過由獨立程式讀回 App 狀態、並對照錄影判斷。每筆結果都寫明錄製時的版本與日期。",
  matrixSub: "通過或失敗、從指令結束到第一次讀回通過的秒數（失敗時為這次執行結束的時間），以及這次錄製的版本與日期。OpenSkydive 取最新一輪多次錄製的中位數那次。點任務名稱開啟附影片的任務頁。",
  slowNotice: "Skydive 的錄影是在我們的電腦上錄的，當時開著幕前調度、網路較慢，Skydive 用時偏長，不作速度比較。",
  demosSub: "每個工具一次真實執行，原速並排播放。七段影片是最新錄影；三段（已標註）仍是舊錄影。影片捲到畫面內自動載入播放，捲出後暫停。Skydive 一欄裡的整欄模糊是我們加的，用來遮住錄製電腦上的私人檔名和視窗；計時和結果沒有改動。",
  olderTag: "舊錄影",
  cellMeta: (r) => `v${ver(r.version)} · ${r.recorded_at.slice(0, 10)}`,
  olderVideo: (s) => `這段影片是舊錄影：${older(s).map((r) => `${r.name} ${r.osd ? build(r, "組建", "影片裡標為", "（）") : `v${ver(r.version)}`}（${r.date}，${r.pass ? "通過" : "失敗"} ${r.time_label.replace(/ s\b/, " 秒")}）`).join("，")}。OpenSkydive v${ver(s.newOsd.version)} 於 ${s.newOsd.date} 重錄，沒有通過，正在修正。本任務列出的結果是新錄影的結果。`,
  reason: (r) => (r.rejudged ? `依錄影判為失敗：讀回${r.rejudged === "recorded PASS" ? "通過" : "失敗"}，但錄影裡的結果與指令不完全一致或看不到。` : `${r.pass ? "通過" : "失敗"}：讀回與錄影一致。`) + (r.readback ? ` 讀回：${r.readback}` : ""),
  l: (m) => [
    `每個工具每項保留一段錄影：OpenSkydive 取 ${m.osdReps} 次中的中位數那次；Skydive 與 Freefall 取最多三次中畫面最清楚的一次。請把結果看作十個錄下來的例子，而不是成功率。`,
    `錄製時間 ${span(m.bar.tools.map((t) => t.date))}，各筆的模型與 App 版本分別列出。有 ${m.bar.older.length} 段影片仍是舊錄影（OpenSkydive 為 ${m.bar.olderOsd.date}），這三項的影片與列出的結果來自不同的錄製。`,
    "輸入方式不同：Skydive 聽合成語音，Freefall 與 OpenSkydive 收文字。語音可能遺失標點（見批次重新命名）。",
    "Freefall 關閉了確認：本該請人確認的地方它直接繼續。",
    "任務參照 OpenAI 與媒體在 Skydive 發表時（2026 年 12 月）展示的例子，不是使用資料。",
  ],
  readme: {
    intro: (page, json) => `[openskydive.bot 上的日常任務評測](${page})：十個大家常拿來展示電腦操作 agent 的任務，交給三個工具：OpenSkydive、Skydive（OpenAI ChatGPT App 裡的電腦操作）與 Freefall。每個工具收到同一句指令並錄影；是否通過由獨立程式讀回 App 的狀態、並對照錄影判斷，工具自己說完成不算（上限 180 秒）。每筆結果都寫明版本與錄製日期，所有數字都來自 [everyday.json](${json})。`,
    ranked: (m) => `${tools(m.bar, (t) => `**${t.name}** v${ver(t.version)}：通過 ${t.passes}/${t.total}（${t.date}）`).join(" · ")}\n\n下面有 ${m.bar.older.length} 張動圖（${m.bar.older.map((x) => x.name).join("、")}）仍是舊錄影：OpenSkydive ${build(m.bar.olderOsd, "組建", "影片裡標為", "（）")}在 ${m.bar.olderOsd.date} 通過；v${ver(m.bar.tools[0].version)} 在 ${m.bar.tools[0].date} 重錄沒有通過，正在修正。舊口徑（不再計入）：${tools(m.bar, (t) => `${t.name} ${t.oldPasses}/${t.oldTotal}（${t.oldDates}）`).join(" · ")}。`,
    gifs: "下面每一項都是真實並排錄影轉成的 GIF，三個工具從指令結束同時開始，原速播放到最慢的工具完成或 45 秒，然後在顯示全部結果的最後一格停 5 秒，再從頭循環。點 GIF 開啟任務頁；**高畫質影片**是完整時長的錄影。Skydive 一欄裡的整欄模糊是我們加的，用來遮住錄製電腦上的私人檔名和視窗；計時和結果沒有改動。",
    older: (s) => `⚠️ 舊錄影，不是表中的結果：${older(s).map((r) => `${r.name} ${r.osd ? build(r, "組建", "影片裡標為", "（）") : `v${ver(r.version)} `}${r.date} ${r.pass ? "✅" : "❌"} ${r.time_label.replace(/ s\b/, " 秒")}`).join(" · ")}。OpenSkydive v${ver(s.newOsd.version)}（${s.newOsd.date}）重錄沒有通過，正在修正。`,
  },
};

export const BAR = { en: EN, "zh-CN": CN, "zh-TW": TW };
