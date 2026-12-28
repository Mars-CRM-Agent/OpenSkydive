// The PowerShell side of front-session-win.js: one process per foreground session. It compiles the C# below
// once, then answers one JSON line on stdout per JSON line on stdin. Every click, key and paste first
// checks that the target process owns the foreground window (else "front-lost:<image>:"), and a click
// also checks that the window under the point is the target's (else "covered"): nothing is posted
// when a check fails. Input goes out with SendInput, as a person's would; the process is per-monitor
// DPI aware, so coordinates are physical pixels, the space of the helper's frame and window ops.

export const CS = `using System; using System.Diagnostics; using System.IO; using System.Runtime.InteropServices; using System.Threading; using System.Windows.Forms;
public static class OsdFrontIn {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MI mi; [FieldOffset(8)] public KI ki; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern short VkKeyScanW(char c);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmInt(IntPtr h, int a, out int v, int s);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  public class W { public long id { get; set; } public string title { get; set; } public bool onscreen { get; set; } public bool capturable { get; set; } public int x { get; set; } public int y { get; set; } public int width { get; set; } public int height { get; set; } }
  // Visible top-level windows of the processes, front to back (EnumWindows order is the z-order), larger
  // than 200 px: the shape wintitles.js gives on macOS. capturable is false under WDA_EXCLUDEFROMCAPTURE
  // or WDA_MONITOR, which keep a window out of screenshots.
  public static W[] Windows(uint[] pids) {
    var list = new System.Collections.Generic.List<W>();
    EnumWindows((h, l) => {
      uint pid = Pid(h); if (Array.IndexOf(pids, pid) < 0 || !IsWindowVisible(h)) return true;
      R r = Frame(h); int w = r.Rt - r.L, ht = r.B - r.T; if (w <= 200 || ht <= 200) return true;
      var sb = new System.Text.StringBuilder(512); GetWindowTextW(h, sb, 512);
      int cloaked = 0; DwmInt(h, 14, out cloaked, 4); uint aff = 0; GetWindowDisplayAffinity(h, out aff);
      list.Add(new W { id = (long)h, title = sb.ToString(), onscreen = cloaked == 0 && !IsIconic(h), capturable = aff == 0, x = r.L, y = r.T, width = w, height = ht });
      return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }
  public static R Frame(IntPtr h) { R r; DwmGetWindowAttribute(h, 9, out r, 16); return r; }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static string Image(IntPtr h) { try { return Process.GetProcessById((int)Pid(h)).ProcessName; } catch { return ""; } }
  static void Must(uint pid) { IntPtr f = GetForegroundWindow(); if (Pid(f) != pid) throw new Exception("front-lost:" + Image(f) + ":"); }
  static uint Post(IN i) { return SendInput(1, new IN[] { i }, Marshal.SizeOf(typeof(IN))); }
  // UIPI (an elevated window in front) makes SendInput return 0 without sending anything.
  static void Send(IN i) { if (Post(i) != 1) throw new Exception("input-refused"); }
  static void Mouse(int x, int y, uint f) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    IN i = new IN(); i.type = 0; i.mi.flags = f | 0x8000 | 0x4000 | 0x0001;
    i.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1)); Send(i);
  }
  static void Key(ushort vk, bool up, bool ext) { IN i = new IN(); i.type = 1; i.ki.vk = vk; i.ki.flags = (up ? 2u : 0u) | (ext ? 1u : 0u); Send(i); }
  // Foreground for h, as pen-win.js does: join the front window's input queue, else a zero-distance
  // mouse move; never a key (an Alt tap puts menus into keyboard mode).
  public static bool Raise(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    for (int t = 0; t < 3 && GetForegroundWindow() != h; t++) {
      uint p; uint fg = GetWindowThreadProcessId(GetForegroundWindow(), out p), me = GetCurrentThreadId();
      bool joined = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
      if (t > 0) { IN i = new IN(); i.type = 0; i.mi.flags = 0x0001; Post(i); }
      SetForegroundWindow(h); BringWindowToTop(h);
      if (joined) AttachThreadInput(me, fg, false);
      Thread.Sleep(150);
    }
    for (int t = 0; t < 20 && GetForegroundWindow() != h; t++) Thread.Sleep(50);
    return GetForegroundWindow() == h;
  }
  public static void Click(uint pid, int x, int y) {
    P p; p.X = x; p.Y = y;
    if (Pid(GetAncestor(WindowFromPoint(p), 2)) != pid) throw new Exception("covered");
    foreach (uint f in new uint[] { 0, 0x0002, 0x0004 }) { Must(pid); Mouse(x, y, f); Thread.Sleep(60); }
  }
  // keys: [vk, ext, ch, mod...] per press; vk 0 with a character takes the key VkKeyScan gives it.
  public static void Keys(uint pid, int[][] keys) {
    foreach (int[] k in keys) {
      int vk = k[0]; bool ext = k[1] != 0; var mods = new System.Collections.Generic.List<ushort>();
      for (int j = 3; j < k.Length; j++) mods.Add((ushort)k[j]);
      if (vk == 0) {
        short s = VkKeyScanW((char)k[2]); if (s == -1) throw new Exception("no key for " + (char)k[2] + " on this keyboard layout");
        vk = s & 0xff; if ((s & 0x100) != 0 && !mods.Contains(0x10)) mods.Add(0x10); if ((s & 0x200) != 0 && !mods.Contains(0x11)) mods.Add(0x11); if ((s & 0x400) != 0 && !mods.Contains(0x12)) mods.Add(0x12);
      }
      Must(pid);
      foreach (ushort m in mods) Key(m, false, m == 0x5B);
      Key((ushort)vk, false, ext); Thread.Sleep(30); Key((ushort)vk, true, ext);
      for (int j = mods.Count - 1; j >= 0; j--) Key(mods[j], true, mods[j] == 0x5B);
      Thread.Sleep(60);
    }
  }
  // Text goes in through the clipboard (one Ctrl+V: an input method would take typed letters as
  // pinyin); the clipboard comes back afterwards. The text is kept out of clipboard history.
  // Clipboard managers open the clipboard right after each change (CLIPBRD_E_CANT_OPEN, seen on the
  // ROG 2026-12-28), so every clipboard call is retried for about 3 s.
  [DllImport("user32.dll")] static extern IntPtr GetOpenClipboardWindow();
  static string Holder() { IntPtr h = GetOpenClipboardWindow(); return h == IntPtr.Zero ? "" : " (held by " + Image(h) + ")"; }
  static void Clip(Action a, string what) {
    var sw = Stopwatch.StartNew();
    while (true) {
      try { a(); return; } catch (ExternalException) { if (sw.ElapsedMilliseconds >= 3000) throw new Exception("clipboard-busy:" + what + Holder()); Thread.Sleep(50); }
    }
  }
  // "pasted", or "pasted; clipboard not restored" when the text went in but the old clipboard could not be put back.
  public static string Paste(uint pid, string text) {
    DataObject keep = new DataObject(); int kept = 0;
    Clip(() => {
      keep = new DataObject(); kept = 0;
      IDataObject d = Clipboard.GetDataObject();
      if (d != null) foreach (string f in d.GetFormats(false)) { try { object v = d.GetData(f, false); if (v != null) { keep.SetData(f, false, v); kept++; } } catch (ExternalException) { throw; } catch { } }
    }, "read");
    DataObject mine = new DataObject(DataFormats.UnicodeText, text);
    mine.SetData("ExcludeClipboardContentFromMonitorProcessing", false, new MemoryStream(new byte[] { 0, 0, 0, 0 }));
    mine.SetData("CanIncludeInClipboardHistory", false, new MemoryStream(new byte[] { 0, 0, 0, 0 }));
    Clip(() => Clipboard.SetDataObject(mine, true), "write");
    Thread.Sleep(100);
    try { Keys(pid, new int[][] { new int[] { 0x56, 0, 0, 0x11 } }); Thread.Sleep(500); }
    finally {
      try { if (kept > 0) Clip(() => Clipboard.SetDataObject(keep, true), "restore"); else Clip(() => Clipboard.Clear(), "restore"); }
      catch { try { Clip(() => Clipboard.Clear(), "clear"); } catch { } text = null; }
    }
    return text == null ? "pasted; clipboard not restored" : "pasted";
  }
}`;

// The loop. Requests: {op, hwnd, pid, x, y, keys, text64, names}; replies {ok: true, ...} or {error}.
// Non-ASCII in a reply is escaped, so the output encoding of the console never matters.
export const PS = `$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
${CS}
'@
[void][OsdFrontIn]::SetProcessDpiAwarenessContext([IntPtr](-4))
function Out1($o) { $j = $o | ConvertTo-Json -Compress -Depth 5; [Console]::Out.WriteLine([regex]::Replace($j, '[^\\x00-\\x7F]', { param($m) '\\u{0:x4}' -f [int][char]$m.Value })); [Console]::Out.Flush() }
function FrameOf($h) { $f = [OsdFrontIn]::Frame($h); @{ x = $f.L; y = $f.T; width = $f.Rt - $f.L; height = $f.B - $f.T; pid = [OsdFrontIn]::Pid($h); id = [long]$h } }
Out1 @{ ok = $true; ready = $true }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $m = $line | ConvertFrom-Json; $h = [IntPtr][long]$m.hwnd; $r = @{ ok = $true }
    switch ($m.op) {
      'front' { $f = [OsdFrontIn]::GetForegroundWindow(); $r.hwnd = [long]$f; $r.pid = [OsdFrontIn]::Pid($f) }
      'cursor' { $c = New-Object OsdFrontIn+P; [void][OsdFrontIn]::GetCursorPos([ref]$c); $r.x = $c.X; $r.y = $c.Y }
      'move' { [void][OsdFrontIn]::SetCursorPos([int]$m.x, [int]$m.y) }
      'raise' { if (-not [OsdFrontIn]::IsWindow($h)) { $r.raised = $false } else { $r.raised = [OsdFrontIn]::Raise($h); $r.frame = FrameOf $h } }
      'still' { $f = [OsdFrontIn]::GetForegroundWindow(); $r.up = [OsdFrontIn]::IsWindow($h) -and -not [OsdFrontIn]::IsIconic($h) -and [OsdFrontIn]::Pid($f) -eq [uint32]$m.pid; if ($r.up) { $r.frame = FrameOf $h } }
      'click' { [OsdFrontIn]::Click([uint32]$m.pid, [int][Math]::Round($m.x), [int][Math]::Round($m.y)) }
      'keys' { [OsdFrontIn]::Keys([uint32]$m.pid, [int[][]]@($m.keys | ForEach-Object { ,[int[]]@($_) })) }
      'paste' { $r.result = [OsdFrontIn]::Paste([uint32]$m.pid, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($m.text64))) }
      'windows' { $ps = @(Get-Process -Name @($m.names) -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id }); $r.windows = @(if ($ps.Count) { [OsdFrontIn]::Windows([uint32[]]$ps) | Where-Object { $_.title } }) }
      'top' { $t = @([OsdFrontIn]::Windows([uint32[]]@([uint32]$m.pid)) | Where-Object { $_.onscreen }); $r.id = if ($t.Count) { $t[0].id } else { 0 } }
      'quit' { Out1 $r; exit 0 }
      default { throw "unknown op $($m.op)" }
    }
    Out1 $r
  } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; Out1 @{ error = $e.Message } }
}`;
