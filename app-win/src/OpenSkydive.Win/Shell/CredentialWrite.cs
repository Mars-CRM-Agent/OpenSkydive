namespace OpenSkydive.Win.Shell;

/// <summary>
/// A write to Windows Credential Manager that reports failure instead of swallowing it (issue #268). The log line
/// names the entry and the error code only, never the exception text, so no key can reach the log.
/// </summary>
public static class CredentialWrite
{
    public static bool Try(string what, Action write, Action<string> log)
    {
        try
        {
            write();
            return true;
        }
        catch (Exception e)
        {
            log($"credential write failed: {what} ({e.GetType().Name} 0x{e.HResult:X8})");
            return false;
        }
    }
}
