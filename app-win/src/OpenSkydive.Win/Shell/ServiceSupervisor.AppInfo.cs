// The app that runs the service, for runtime.json (src/runtime-file.js, docs/clients/discovery.md): the service
// cannot tell it from its own path when it runs from a checkout. Same variables as macOS (ServiceSupervisor.swift).
namespace OpenSkydive.Win.Shell;

public sealed partial class ServiceSupervisor
{
    private static void AddAppInfo(IDictionary<string, string?> env)
    {
        env["OPENSKYDIVE_APP_PATH"] = Environment.ProcessPath ?? "";
        env["OPENSKYDIVE_APP_VERSION"] = UpdateCheck.Current;
    }
}
