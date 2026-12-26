using Windows.Security.Credentials;

namespace OpenSkydive.Win.Shell;

/// <summary>
/// API keys pasted in Settings &gt; Model, one per provider name, in Windows Credential Manager (the macOS app keeps
/// them in the Keychain); never in config.json. The service gets them when the app starts it, in the variable
/// OPENSKYDIVE_KEY_&lt;NAME&gt; (src/config.js storedKeyVar), so a new key applies after the service restarts.
/// </summary>
public static class ModelKeys
{
    const string Resource = "OpenSkydive model API key";

    /// <summary>src/config.js storedKeyVar: upper case, every character but A-Z and 0-9 as "_".</summary>
    public static string EnvVar(string provider) =>
        "OPENSKYDIVE_KEY_" + new string([.. provider.ToUpperInvariant().Select(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9' ? c : '_')]);

    public static string? Read(string provider)
    {
        if (string.IsNullOrWhiteSpace(provider)) return null;
        try
        {
            var c = new PasswordVault().Retrieve(Resource, provider);
            c.RetrievePassword();
            return string.IsNullOrEmpty(c.Password) ? null : c.Password;
        }
        catch { return null; }
    }

    /// <summary>A key OpenSkydive will use: pasted here (Credential Manager) or saved through the service (<see cref="SavedKeyFile"/>).</summary>
    public static bool Has(string provider) => Read(provider) is not null || SavedKeyFile.Has(provider);

    /// <summary>Saves the key; false (and a line in the log) when Credential Manager refuses it.</summary>
    public static bool Save(string provider, string key)
    {
        if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(key)) return false;
        Delete(provider);
        var ok = CredentialWrite.Try("model key", () => new PasswordVault().Add(new PasswordCredential(Resource, provider, key.Trim())),
            line => CrashLog.Write(line, null));
        // The service prefers a key saved through it; a key pasted now is the newer one.
        SavedKeyFile.Move(provider);
        return ok;
    }

    /// <summary>Removes the provider's key wherever it is kept (Remove under Provider, a removed relay).</summary>
    public static void Forget(string provider)
    {
        Delete(provider);
        SavedKeyFile.Move(provider);
    }

    public static void Delete(string provider)
    {
        if (string.IsNullOrWhiteSpace(provider)) return;
        try
        {
            var vault = new PasswordVault();
            vault.Remove(vault.Retrieve(Resource, provider));
        }
        catch { } // none saved
    }

    /// <summary>A renamed provider keeps its key.</summary>
    public static void Rename(string from, string to)
    {
        if (from == to || string.IsNullOrEmpty(to)) return;
        SavedKeyFile.Move(from, to);
        if (Read(from) is not { } key) return;
        Save(to, key);
        Delete(from);
    }

    /// <summary>Adds OPENSKYDIVE_KEY_&lt;NAME&gt; for every provider in config.json that has a saved key, and for the
    /// live video services before config.json lists them: the Agent menu offers those, and marks one with no key
    /// (issue #246).</summary>
    public static void AddTo(IDictionary<string, string?> env)
    {
        try
        {
            foreach (var name in new ConfigStore().Providers.Select(p => p.Name).Concat(LiveVideo.Services.Select(s => s.ProviderName)))
                if (Read(name) is { } key) env[EnvVar(name)] = key;
        }
        catch { } // an unreadable config or vault: the service starts without pasted keys
    }
}
