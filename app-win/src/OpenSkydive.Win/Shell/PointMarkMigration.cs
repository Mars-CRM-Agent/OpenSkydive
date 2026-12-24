namespace OpenSkydive.Win.Shell;

/// <summary>
/// One-time migration for point shots (2026-12-24): marks appeared on every click while listening, so both
/// switches are off by default. Every prefs file an older version saved holds both switches (true by default),
/// so a file at version 0 has both turned off once; a switch the user turns on after that stays on.
/// </summary>
public static class PointMarkMigration
{
    public const int Version = 1;

    public static bool Apply(ref int pointMarkDefaults, ref bool pointShots, ref bool pointClickMarks)
    {
        if (pointMarkDefaults >= Version) return false;
        pointShots = false;
        pointClickMarks = false;
        pointMarkDefaults = Version;
        return true;
    }
}
