namespace OpenSkydive.CommandBar;

/// <summary>
/// Tells a Voice Capture DSP that has gone silent from one doing its job. While the speakers play, the DSP's echo
/// suppression returns exact digital zeros (branch-office laptop, 2026-12-27: 100% zero samples during the AI's line);
/// with the speakers idle it passed the room through at the microphone's own level. Output that stays exact zero for
/// <see cref="Limit"/> while the speakers are silent is a suspect: the caller then asks the microphone itself
/// (<see cref="Clear"/>), because a very quiet room may be zeroed as well and must not be taken for a stuck DSP.
/// </summary>
public sealed class ZeroWatch
{
    public static readonly TimeSpan Limit = TimeSpan.FromSeconds(8);
    DateTime? since;

    /// <summary>
    /// Feeds one chunk of 16-bit PCM. <paramref name="speakersBusy"/> is true when the speakers' meter showed sound,
    /// or when it could not be read (then nothing is judged). Returns true once the output is suspect.
    /// </summary>
    public bool Stuck(ReadOnlySpan<byte> pcm, bool speakersBusy, DateTime now)
    {
        if (speakersBusy || !AllZero(pcm)) { since = null; return false; }
        since ??= now;
        return now - since.Value >= Limit;
    }

    /// <summary>
    /// The microphone's answer to a suspect: when it hears nothing the room is just quiet, the watch starts over and
    /// this returns true (all clear); when it hears the room, this returns false: the DSP stopped listening.
    /// </summary>
    public bool Clear(bool micHears)
    {
        if (micHears) return false;
        since = null;
        return true;
    }

    static bool AllZero(ReadOnlySpan<byte> pcm)
    {
        foreach (var b in pcm) if (b != 0) return false;
        return true;
    }
}
