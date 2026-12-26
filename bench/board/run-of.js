// The run a scripted take started (bench/board live runs): GET /events replays recent events to a new
// subscriber, so a take's events file also holds earlier runs. The take's run is the first run whose first
// event comes after the app was launched and that ends with an answer (a run the bar stopped at once, "Stopped.",
// is skipped). Returns {run, events, final} or null.
export function runOf(text, launchMs) {
  const events = text.split("\n").filter((l) => l.startsWith("data: ")).map((l) => { try { return JSON.parse(l.slice(6)); } catch { return null; } }).filter(Boolean);
  const first = new Map();
  for (const e of events) if (e.run_id && e.t && !first.has(e.run_id)) first.set(e.run_id, e.t);
  for (const [run, t] of first) {
    if (t < launchMs - 200) continue;
    // skip a run the bar stopped at once ("Stopped.") and a take's warm-up wipe (the Windows takes open with 擦掉)
    const final = events.find((e) => e.run_id === run && e.type === "final" && e.text !== "Stopped." && !/^已擦掉屏幕上的书写/.test(e.text ?? ""));
    if (final) return { run, events: events.filter((e) => e.run_id === run), final };
  }
  return null;
}
