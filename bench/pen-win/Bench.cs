// Bench helpers for bench/pen-win/pauses.js (Windows PowerShell 5, C# 5): find the windows a
// process owns, capture the screen, find a white canvas and count the strokes drawn on it.
using System; using System.Collections.Generic; using System.Drawing; using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class OsdBench {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  // Visible, titled top-level windows of the given process ids.
  public static IntPtr[] Windows(uint[] pids) {
    var set = new HashSet<uint>(pids); var r = new List<IntPtr>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p);
      if (set.Contains(p) && IsWindowVisible(h) && GetWindowTextLength(h) > 0) r.Add(h); return true; }, IntPtr.Zero);
    return r.ToArray();
  }
  public static Bitmap Grab(int x, int y, int w, int h) {
    var b = new Bitmap(w, h, PixelFormat.Format24bppRgb);
    using (var g = Graphics.FromImage(b)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
    return b;
  }
  static byte[] Px(Bitmap b, out int stride) {
    var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    stride = d.Stride; var a = new byte[stride * b.Height]; Marshal.Copy(d.Scan0, a, 0, a.Length); b.UnlockBits(d); return a;
  }
  // The canvas: the tallest block of rows whose longest pure-white run has the same start and length.
  // Returns {left, top, width, height} in the bitmap, or null.
  public static int[] WhiteBox(Bitmap b) {
    int s; var a = Px(b, out s); int W = b.Width, H = b.Height; var st = new int[H]; var ln = new int[H];
    for (int y = 0; y < H; y++) { int bs = 0, bl = 0, cs = 0, cl = 0;
      for (int x = 0; x < W; x++) { int i = y * s + x * 3;
        if (a[i] == 255 && a[i + 1] == 255 && a[i + 2] == 255) { if (cl == 0) cs = x; cl++; if (cl > bl) { bl = cl; bs = cs; } } else cl = 0; }
      st[y] = bs; ln[y] = bl; }
    int best = 0, bt = 0;
    for (int y = 0; y < H; ) { int z = y + 1;
      while (z < H && ln[y] > 100 && Math.Abs(st[z] - st[y]) <= 2 && Math.Abs(ln[z] - ln[y]) <= 2) z++;
      if (ln[y] > 100 && z - y > best) { best = z - y; bt = y; } y = z; }
    return best < 100 ? null : new int[] { st[bt], bt, ln[bt], best };
  }
  static bool[] Ink(Bitmap b) {
    int s; var a = Px(b, out s); var m = new bool[b.Width * b.Height];
    for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++) { int i = y * s + x * 3; m[y * b.Width + x] = a[i] + a[i + 1] + a[i + 2] < 384; }
    return m;
  }
  // Strokes on the bitmap: 8-connected groups of dark pixels, ignoring specks under 3 pixels.
  public static int Count(Bitmap b) {
    var m = Ink(b); int W = b.Width, H = b.Height, n = 0; var seen = new bool[m.Length]; var q = new Stack<int>();
    for (int i = 0; i < m.Length; i++) { if (!m[i] || seen[i]) continue; int size = 0; seen[i] = true; q.Push(i);
      while (q.Count > 0) { int c = q.Pop(); size++; int cx = c % W, cy = c / W;
        for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) { int x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue; int j = y * W + x; if (m[j] && !seen[j]) { seen[j] = true; q.Push(j); } } }
      if (size >= 3) n++; }
    return n;
  }
  // Points (x, y pairs, bitmap pixels) with no ink within r pixels: ends a stroke failed to reach.
  public static int Bare(Bitmap b, int[] pts, int r) {
    var m = Ink(b); int W = b.Width, H = b.Height, bare = 0;
    for (int k = 0; k + 1 < pts.Length; k += 2) { bool hit = false;
      for (int dy = -r; dy <= r && !hit; dy++) for (int dx = -r; dx <= r && !hit; dx++) { int x = pts[k] + dx, y = pts[k + 1] + dy;
        if (x >= 0 && y >= 0 && x < W && y < H && m[y * W + x]) hit = true; }
      if (!hit) bare++; }
    return bare;
  }
}
