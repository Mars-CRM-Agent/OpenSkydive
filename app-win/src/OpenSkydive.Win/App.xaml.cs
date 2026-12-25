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
        // Debug builds only: --crash-test throws on the UI thread two seconds after launch (Shell/CrashReport.cs).
        if (Environment.GetCommandLineArgs().Contains("--crash-test"))
        {
            var timer = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread().CreateTimer();
            timer.Interval = TimeSpan.FromSeconds(2);
            timer.Tick += (_, _) => CrashTest();
            timer.Start();
        }
#endif
    }

#if DEBUG
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void CrashTest() => throw new InvalidOperationException("crash test");
#endif
}
