using System.Runtime.InteropServices;
using Microsoft.Windows.System.Power;
using Windows.UI.ViewManagement;

namespace OpenSkydive.CommandBar;

/// <summary>
/// When the command bar may use refractive liquid glass, and when its glass must be opaque. Liquid glass keeps a live
/// copy of the desktop and runs a custom pixel shader, so it steps down to the blur backdrop when the user turned
/// transparency effects off, uses a high-contrast theme, has energy saver on, works over Remote Desktop, or the
/// display runs on a software adapter (Microsoft Basic Render Driver / WARP). With transparency off or high contrast
/// the glass is also opaque (<see cref="Opaque"/>), as Windows' own materials are.
/// A change while the app runs turns liquid glass off at once (<see cref="LiquidGlass.Disable"/>); turning the
/// setting back on takes effect at the next start, since the desktop copy is set up when a window opens.
/// </summary>
static class GlassPolicy
{
    static UISettings? ui;
    static AccessibilitySettings? access;

    /// <summary>Transparency effects are off or a high-contrast theme is on: glass falls back to a solid fill.</summary>
    public static bool Opaque
    {
        get
        {
            try { return !(ui ??= new UISettings()).AdvancedEffectsEnabled || (access ??= new AccessibilitySettings()).HighContrast; }
            catch { return false; }
        }
    }

    /// <summary>Why liquid glass should stay off on this system now, or null when it may run.</summary>
    public static string? Blocker()
    {
        try
        {
            ui ??= new UISettings();
            access ??= new AccessibilitySettings();
            if (!ui.AdvancedEffectsEnabled) return "transparency effects off";
            if (access.HighContrast) return "high contrast";
            if (EnergySaverOn()) return "energy saver on";
            if (GetSystemMetrics(SM_REMOTESESSION) != 0) return "remote session";
            if (SoftwareAdapter()) return "software display adapter";
            return null;
        }
        catch (Exception e) { return $"policy probe failed: {e.Message}"; }
    }

    /// <summary>Turns liquid glass off when one of the settings above changes while the app runs.</summary>
    public static void Watch()
    {
        try
        {
            ui ??= new UISettings();
            access ??= new AccessibilitySettings();
            ui.AdvancedEffectsEnabledChanged += (_, _) => Recheck();
            access.HighContrastChanged += (_, _) => Recheck();
            PowerManager.EnergySaverStatusChanged += (_, _) => Recheck();
        }
        catch { }
    }

    static void Recheck()
    {
        if (Blocker() is { } reason) LiquidGlass.Disable(reason);
    }

    static bool EnergySaverOn()
    {
        try { return PowerManager.EnergySaverStatus == EnergySaverStatus.On; }
        catch { return false; }
    }

    const int SM_REMOTESESSION = 0x1000;
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);

    [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(in Guid riid, out nint factory);

    [StructLayout(LayoutKind.Sequential)]
    unsafe struct AdapterDesc1
    {
        public fixed char Description[128];
        public uint VendorId, DeviceId, SubSysId, Revision;
        public nuint DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory;
        public long Luid;
        public uint Flags;
    }

    /// <summary>
    /// The primary adapter is a software rasteriser (DXGI_ADAPTER_FLAG_SOFTWARE, or Microsoft's Basic Render Driver
    /// 0x1414:0x8c): every shader pass would run on the CPU.
    /// </summary>
    static unsafe bool SoftwareAdapter()
    {
        var iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"); // IDXGIFactory1
        if (CreateDXGIFactory1(iid, out var factory) < 0 || factory == 0) return false;
        nint adapter = 0;
        try
        {
            // IDXGIFactory1::EnumAdapters1 is vtable slot 12; IDXGIAdapter1::GetDesc1 is slot 10.
            var enumAdapters1 = (delegate* unmanaged[Stdcall]<nint, uint, out nint, int>)(*(nint**)factory)[12];
            if (enumAdapters1(factory, 0, out adapter) < 0 || adapter == 0) return false;
            var getDesc1 = (delegate* unmanaged[Stdcall]<nint, out AdapterDesc1, int>)(*(nint**)adapter)[10];
            if (getDesc1(adapter, out var desc) < 0) return false;
            return (desc.Flags & 2) != 0 || (desc.VendorId == 0x1414 && desc.DeviceId == 0x8c);
        }
        finally
        {
            if (adapter != 0) Marshal.Release(adapter);
            Marshal.Release(factory);
        }
    }
}
