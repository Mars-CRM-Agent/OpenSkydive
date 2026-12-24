using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

namespace OpenSkydive.FitTests;

/// <summary>
/// `--text-scale 225` runs this process at that Windows "Text size" without touching the user's setting: HKEY_CURRENT_USER
/// is mapped to a scratch key that holds only the text size, before XAML starts and reads it.
/// </summary>
internal static class TextScale
{
    private const string Scratch = @"Software\OpenSkydive\FitTests";
    private static readonly nint CurrentUser = unchecked((nint)(int)0x80000001);

    [ModuleInitializer]
    internal static void Apply()
    {
        var args = Environment.GetCommandLineArgs();
        var i = Array.IndexOf(args, "--text-scale");
        if (i < 0 || i + 1 >= args.Length || !int.TryParse(args[i + 1], out var percent)) return;
        var root = $@"{Scratch}\{percent}";
        using (var key = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(root + @"\Software\Microsoft\Accessibility"))
            key.SetValue("TextScaleFactor", percent, Microsoft.Win32.RegistryValueKind.DWord);
        using var top = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(root, writable: true)!;
        RegOverridePredefKey(CurrentUser, top.Handle.DangerousGetHandle());
    }

    [DllImport("advapi32.dll")] private static extern int RegOverridePredefKey(nint key, nint newKey);
}
