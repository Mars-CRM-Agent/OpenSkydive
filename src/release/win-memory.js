// Memory check before the Windows release build (docs/releasing.md, "Windows"). package.ps1 compiles the helper with
// rustc and the app with dotnet; on 2026-12-24 a build started while the host had little free commit and died
// part-way (rustc out of memory). The build now starts only when the host's free commit (what Windows can still
// promise to new allocations, RAM plus page file) covers the build's peak with room to spare.
//   OPENSKYDIVE_WIN_MIN_COMMIT_GIB  override the threshold (GiB)

/**
 * Peak commit of the build's own processes (cargo, rustc, dotnet, MSBuild, node, ISCC), rounded up. Measured on the
 * ROG on 2026-12-24 for v0.1.49, sampled every 5 s: 2.2 GiB before the build, 5.0 GiB at the peak (rustc 2.4 GiB).
 */
export const BUILD_PEAK_GIB = 5;
/**
 * Free commit needed before the build starts: the peak plus room for the rest of the host, which moved free commit
 * by up to 30 GiB in five minutes during the same measurement (WSL and emulators growing and shrinking).
 */
export const MIN_FREE_COMMIT_GIB = 20;
export const RETRY_MS = 60_000;
export const WAIT_MS = 30 * 60_000;

/** One read: free commit and free physical memory in GiB, and the processes holding the most commit. */
export const memoryScript = () => [
  "$o = Get-CimInstance Win32_OperatingSystem",
  "$top = Get-Process | Sort-Object PagedMemorySize64 -Descending | Select-Object -First 3 | " +
    "ForEach-Object { @{ name = $_.ProcessName; pid = $_.Id; commit_gib = [math]::Round($_.PagedMemorySize64 / 1GB, 1) } }",
  "@{ commit_gib = [math]::Round($o.FreeVirtualMemory / 1MB, 1); phys_gib = [math]::Round($o.FreePhysicalMemory / 1MB, 1); top = @($top) } | ConvertTo-Json -Compress -Depth 3",
].join("\n");

/** Parses memoryScript's output; throws on anything that is not its JSON. */
export function readMemory(out) {
  const m = JSON.parse(String(out ?? "").trim().replace(/^\uFEFF/, ""));
  if (typeof m.commit_gib !== "number") throw new Error(`unreadable memory report: ${out}`);
  return { commit_gib: m.commit_gib, phys_gib: m.phys_gib, top: [].concat(m.top ?? []) };
}

export const describeMemory = (m) =>
  `${m.commit_gib} GiB free commit, ${m.phys_gib} GiB free physical; most commit: ` +
  (m.top.map((p) => `${p.name} (pid ${p.pid}) ${p.commit_gib} GiB`).join(", ") || "unknown");

/**
 * Waits until `read()` reports at least `min` GiB of free commit, reading every `every` ms for at most `wait` ms.
 * A read that fails counts as a miss. Throws with the last numbers and the top processes when time runs out.
 */
export async function waitForCommit({ read, min = MIN_FREE_COMMIT_GIB, every = RETRY_MS, wait = WAIT_MS, sleep, log = () => {}, now = Date.now }) {
  const deadline = now() + wait;
  let last = null;
  for (;;) {
    try { last = read(); } catch (e) { log(`windows: memory read failed: ${e.message}`); }
    if (last && last.commit_gib >= min) return last;
    if (now() + every > deadline) {
      const what = last ? describeMemory(last) : "memory could not be read";
      throw new Error(`windows build host has under ${min} GiB free commit after ${Math.round(wait / 60_000)} min: ${what}`);
    }
    if (last) log(`windows: waiting for ${min} GiB free commit (${describeMemory(last)})`);
    await sleep(every);
  }
}
