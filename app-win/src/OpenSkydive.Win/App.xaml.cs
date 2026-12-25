using Microsoft.UI.Xaml;
using OpenSkydive.Win.Shell;

namespace OpenSkydive.Win;

public partial class App : Application
{
    private ShellApp? _shell;

    public App()
    {
        InitializeComponent();
        // A tray app: closing its last window (onboarding, Settings, What's New) must not end the process. The
        // default, OnLastWindowClose, ended it when onboarding closed on "Start using", leaving the service behind.
        DispatcherShutdownMode = DispatcherShutdownMode.OnExplicitShutdown;
        CrashLog.Install(this);
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        _shell = new ShellApp();
        _shell.Launch(Environment.GetCommandLineArgs());
#if DEBUG
        // Debug builds only: --crash-test throws on a background thread two seconds after launch, which reaches
        // AppDomain.UnhandledException (Shell/CrashLog.cs, Shell/CrashReport.cs). An exception in a DispatcherQueue
        // timer callback would not: WinUI fails fast there (0xC000027B) before either handler runs.
        if (Environment.GetCommandLineArgs().Contains("--crash-test"))
            new System.Threading.Thread(() => { System.Threading.Thread.Sleep(2000); CrashTest(); }) { IsBackground = true }.Start();
#endif
    }

#if DEBUG
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void CrashTest() => throw new InvalidOperationException("crash test");
#endif
}
