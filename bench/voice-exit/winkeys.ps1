# Helpers for win-manual.ps1: real key presses and clicks (SendInput), the system's microphone-in-use record for one
# executable (the CapabilityAccessManager store the taskbar's microphone indicator reads), and an app's UIA buttons.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Keys {
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public KI k; [FieldOffset(0)] public MI m; }
  [StructLayout(LayoutKind.Sequential)] struct IN { public uint type; public U u; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  // The first top-level window of a process whose class starts with a prefix, visible or not.
  public static IntPtr WindowOf(uint pid, string prefix) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p != pid) return true;
      var c = new System.Text.StringBuilder(128); GetClassName(h, c, 128);
      if (c.ToString().StartsWith(prefix)) { found = h; return false; } return true; }, IntPtr.Zero);
    return found;
  }
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  // The window that takes a key press now, as "<pid> <class>": a key the bar never sees went to this window.
  public static string Foreground() {
    var h = GetForegroundWindow(); if (h == IntPtr.Zero) return "none";
    uint p; GetWindowThreadProcessId(h, out p); var c = new System.Text.StringBuilder(128); GetClassName(h, c, 128);
    return p + " " + c;
  }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr h, uint a, out IntPtr t);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int l, out int r);
  // The window in front runs elevated: Windows then drops every key this script sends (UIPI), without an error.
  public static bool ForegroundElevated() {
    var h = GetForegroundWindow(); if (h == IntPtr.Zero) return false;
    uint pid; GetWindowThreadProcessId(h, out pid); var p = OpenProcess(0x1000, false, pid); if (p == IntPtr.Zero) return true;
    IntPtr t; int v = 1, r; if (OpenProcessToken(p, 8, out t)) { GetTokenInformation(t, 20, out v, 4, out r); CloseHandle(t); }
    CloseHandle(p); return v != 0;
  }
  static void K(ushort vk, bool up, bool ext) {
    var i = new IN { type = 1 }; i.u.k.vk = vk; i.u.k.flags = (up ? 2u : 0u) | (ext ? 1u : 0u);
    SendInput(1, new[] { i }, Marshal.SizeOf(typeof(IN)));
  }
  // A chord: every key down in order, then up in reverse.
  public static void Chord(ushort[] vks) { foreach (var v in vks) { K(v, false, false); Thread.Sleep(15); } Thread.Sleep(40); for (int j = vks.Length - 1; j >= 0; j--) { K(vks[j], true, false); Thread.Sleep(15); } }
  // One modifier tapped alone (the voice key): Right Alt is an extended key.
  public static void Tap(ushort vk, bool ext) { K(vk, false, ext); Thread.Sleep(90); K(vk, true, ext); }
  public static void Click(int x, int y) {
    SetCursorPos(x, y); Thread.Sleep(60);
    var d = new IN { type = 0 }; d.u.m.flags = 2; var u = new IN { type = 0 }; u.u.m.flags = 4;
    SendInput(1, new[] { d }, Marshal.SizeOf(typeof(IN))); Thread.Sleep(40); SendInput(1, new[] { u }, Marshal.SizeOf(typeof(IN)));
  }
}
"@
$VK = @{ Ctrl = 0x11; Alt = 0x12; Shift = 0x10; Esc = 0x1B; L = 0x4C; K = 0x4B; RAlt = 0xA5 }
function Press-Launcher { [Keys]::Chord([uint16[]]@($VK.Ctrl, $VK.Alt, $VK.Shift, $VK.L)) }
function Press-Stop { [Keys]::Chord([uint16[]]@($VK.Ctrl, $VK.Alt, $VK.Shift, $VK.K)) }
function Press-Esc { [Keys]::Chord([uint16[]]@($VK.Esc)) }
function Press-VoiceKey { [Keys]::Tap([uint16]$VK.RAlt, $true) }

# Microphone in use by this executable, as Windows records it: LastUsedTimeStop is 0 while a capture is open.
function Mic-On($exe) {
  $key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged\" + $exe.Replace("\", "#")
  $p = Get-ItemProperty $key -ErrorAction SilentlyContinue
  if (-not $p) { return $false }
  return ([long]$p.LastUsedTimeStop -eq 0) -or ([long]$p.LastUsedTimeStart -gt [long]$p.LastUsedTimeStop)
}

# The app's top-level windows by title (UIA), e.g. "OpenSkydive Command Bar", "OpenSkydive Running".
function App-Windows([int]$procId) {
  $c = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty, $procId)
  @([Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $c) |
    Where-Object { $_.Current.BoundingRectangle.Width -gt 8 -and -not $_.Current.IsOffscreen })
}
# The stop control of one window: RunBadge's is its smallest unnamed button (16 DIP, beside the 34 DIP mark button);
# the bar's is the rightmost unnamed square button of its top row (the 38 DIP action button beside the text field;
# the gear and speaker sit in the row below). Clicked with the real pointer.
function Click-StopButton([int]$procId, [string]$title) {
  $w = App-Windows $procId | Where-Object { $_.Current.Name -eq $title } | Select-Object -First 1
  if (-not $w) { return "no window $title" }
  $bc = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
  $all = @($w.FindAll([Windows.Automation.TreeScope]::Descendants, $bc) | Where-Object { -not $_.Current.Name -and -not $_.Current.AutomationId -and $_.Current.BoundingRectangle.Width -gt 4 })
  $sq = @($all | Where-Object { [math]::Abs($_.Current.BoundingRectangle.Width - $_.Current.BoundingRectangle.Height) -le 3 })
  $b = if ($title -eq "OpenSkydive Running") { $sq | Sort-Object { $_.Current.BoundingRectangle.Width } | Select-Object -First 1 } else { $top = ($sq | ForEach-Object { $_.Current.BoundingRectangle.Y } | Measure-Object -Minimum).Minimum; $sq | Where-Object { $_.Current.BoundingRectangle.Y -lt $top + 12 } | Sort-Object { $_.Current.BoundingRectangle.Right } | Select-Object -Last 1 }
  if (-not $b) { return "no button in $title ($($all.Count) unnamed)" }
  $r = $b.Current.BoundingRectangle
  [Keys]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
  "clicked $([int]$r.Width)x$([int]$r.Height) at $([int]($r.X + $r.Width / 2)),$([int]($r.Y + $r.Height / 2)) of $($sq.Count) square"
}
# The tray menu's Stop: the WM_COMMAND (id 1002, TrayIcon.CmdStop) the menu hands its host window.
function Tray-Stop([int]$procId) {
  $h = [Keys]::WindowOf([uint32]$procId, "OpenSkydiveTrayHost_")
  if ($h -eq [IntPtr]::Zero) { return "no tray window" }
  [void][Keys]::PostMessage($h, 0x0111, [IntPtr]1002, [IntPtr]::Zero); "posted Stop to the tray host"
}
