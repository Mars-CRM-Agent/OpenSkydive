namespace OpenSkydive.Win.Shell;

/// <summary>
/// Whether a service already answers on the port before the app starts its own, as on macOS (ServiceSupervisor.swift
/// locateOrSpawn): one that is merely restarting gets ten tries, but a port nobody listens on twice in a row has no
/// service, so the app starts its own at once. Windows retries a connect to a closed loopback port for about 2 s,
/// longer than a probe waits, so a refusal looked like a slow answer and every start, also the one after an update,
/// left the port closed for 23 s. Binding the port says at once that nobody listens.
/// </summary>
public static class ServiceLocate
{
    /// <summary>The health a running service answered, or null when the app should start its own.</summary>
    public static async Task<T?> FindAsync<T>(Func<Task<T?>> probe, Func<bool> portFree, Func<Task> wait, int tries = 10) where T : class
    {
        var free = 0;
        for (var i = 0; i < tries; i++)
        {
            if (portFree())
            {
                if (++free >= 2) return null;
            }
            else
            {
                free = 0;
                if (await probe() is { } health) return health;
            }
            await wait();
        }
        return null;
    }
}
