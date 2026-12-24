// macOS Keynote chart tool: select the slide's chart, switch its chart type and toggle its legend in one background call.
const KN = "com.apple.Keynote";
const KEYNOTE_RE = /\bkeynote\b|幻灯片|图表|饼图|柱状图|条形图|图例|\b(slide|chart|legend|pie\s*chart|bar\s*chart)\b/i;

export const wantsKeynote = (messages) =>
  messages.some((m) => m.role === "user" && typeof m.content === "string" && KEYNOTE_RE.test(m.content));

export const KEYNOTE_HELP = "Update the chart on the current Keynote slide (change chart type and/or show/hide its legend) in one background call without clicking step-by-step.";
export const KEYNOTE_PROPERTIES = {
  action: { type: "string", enum: ["update_chart"], description: "Update the chart on the active Keynote slide" },
  chart_type: { type: "string", enum: ["bar", "column", "line", "pie", "area", "scatter"], description: "Optional target chart type (2D Bar, 2D Column, 2D Line, 2D Pie, etc.)" },
  legend: { type: "boolean", description: "Optional: true to show the chart legend, false to hide it" },
};

// Parse numbered AX dump lines into { index, role, text, raw }.
export function parseAxLines(dump) {
  const out = [];
  for (const line of String(dump ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+([a-z][a-z ]*?)(?:\s+(.*))?$/i.exec(line);
    if (!m) continue;
    out.push({ index: Number(m[1]), role: m[2].trim().toLowerCase(), text: (m[3] ?? "").trim(), raw: line });
  }
  return out;
}

export const CHART_TYPE_PREFS = {
  bar: ["2D Bar", "2D Column", "Bar", "Column"],
  column: ["2D Column", "2D Bar", "Column"],
  line: ["2D Line", "Line"],
  pie: ["2D Pie", "Pie"],
  area: ["2D Area", "Area"],
  scatter: ["2D Scatter", "Scatter"],
};

export const isLegendBox = (e) => e.role.includes("check") && /\blegend\b|图例/i.test(e.text);
const isChartTab = (e) => (e.role.includes("radio") || e.role.includes("button")) && /\bchart\b|图表/i.test(e.text) && !/add|insert|edit|data|type/i.test(e.text);
export const isChartTypePopup = (e) => e.role.includes("pop") && /\b(2d|3d)\s*(pie|bar|column|line|area|scatter|donut|bubble)|chart type|图表类型/i.test(e.text);

export async function runKeynote(args = {}, { rt } = {}) {
  const action = String(args.action ?? "").toLowerCase();
  if (action !== "update_chart") return { text: "error: action must be update_chart" };
  const x = rt?.engine?.x;
  if (!x?.ax || !x?.click || !x?.key) return { text: "error: native executor unavailable; use observe and click instead" };

  const read = async () => parseAxLines(await x.ax(KN));
  let els = await read();

  // Ensure the chart on the slide is selected: Tab steps through canvas objects until the Format sidebar shows Chart/Legend.
  for (let i = 0; i < 6 && !els.some(isLegendBox) && !els.some(isChartTab); i++) {
    await x.key(KN, "Tab");
    await new Promise((ok) => setTimeout(ok, 180));
    els = await read();
  }

  // If the Chart inspector tab is visible but Legend isn't yet, click the Chart tab.
  if (!els.some(isLegendBox)) {
    const tab = els.find(isChartTab);
    if (tab) {
      await x.click(KN, tab.index);
      await new Promise((ok) => setTimeout(ok, 200));
      els = await read();
    }
  }

  const changes = [];

  try {
    if (args.chart_type) {
      const popup = els.find(isChartTypePopup);
      if (!popup) return { text: "error: could not find Keynote Chart Type pop-up button (select the chart and use observe/click)" };
      const prefs = CHART_TYPE_PREFS[String(args.chart_type).toLowerCase()] ?? [args.chart_type];
      let picked = null;
      for (const opt of prefs) {
        try {
          await x.click(KN, popup.index, { option: opt });
          picked = opt;
          break;
        } catch { /* try next label */ }
      }
      if (!picked) return { text: `error: could not switch Keynote chart type to ${args.chart_type}` };
      changes.push(`chart type -> ${picked}`);
      await new Promise((ok) => setTimeout(ok, 220));
      els = await read();
    }

    if (typeof args.legend === "boolean") {
      const box = els.find(isLegendBox);
      if (!box) return { text: "error: could not find Keynote Legend checkbox" };
      const checked = /Value:\s*1\b|\bchecked\b|\bselected\b/i.test(box.text);
      if (checked !== args.legend) {
        await x.click(KN, box.index);
        changes.push(`legend -> ${args.legend ? "shown" : "hidden"}`);
      } else {
        changes.push(`legend already ${args.legend ? "shown" : "hidden"}`);
      }
    }
  } finally {
    await x.reset?.(KN).catch(() => {});
  }

  return { text: changes.length ? `ok: updated Keynote chart (${changes.join(", ")})` : "ok: no chart changes requested" };
}
