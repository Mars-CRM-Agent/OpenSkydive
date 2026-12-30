using System.Runtime.InteropServices;
using System.Text;

namespace OpenSkydive.CommandBar;

sealed partial class MagnifierSource
{
    delegate bool VisitWindow(nint handle, nint arg);
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint tid, VisitWindow visit, nint arg);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(nint handle, StringBuilder name, int max);

    // WinUI hosts an unconstrained MenuFlyout in its own HWND. Without filtering it,
    // the last desktop sample can replay the dismissed menu under the moving glass.
    internal static Action? ExcludeMenu()
    {
        if (!LiquidGlass.Enabled) return null;
        var menus = new List<nint>();
        var name = new StringBuilder(128);
        EnumThreadWindows(GetCurrentThreadId(), (hwnd, _) =>
        {
            if (GetClassName(hwnd, name, name.Capacity) > 0 && name.ToString() == "Microsoft.UI.Content.PopupWindowSiteBridge")
                menus.Add(hwnd);
            return true;
        }, 0);
        if (menus.Count == 0) return null;
        lock (excluded) { excluded.AddRange(menus); excludedVersion++; }
        return () =>
        {
            lock (excluded)
            {
                foreach (var menu in menus) excluded.Remove(menu);
                excludedVersion++;
            }
        };
    }
}
