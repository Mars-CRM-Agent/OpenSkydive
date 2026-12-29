using OpenSkydive.CommandBar;
using OpenSkydive.Win.Shell;

static void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"FAIL: {msg}");
}

const uint VK_LCTRL = VoiceKeyState.VK_LCONTROL;
const uint VK_LALT = VoiceKeyState.VK_LMENU;
const uint VK_RALT = VoiceKeyState.VK_RMENU;
const uint VK_TAB = 0x09;
const uint VK_F4 = 0x73;
const uint VK_SPACE = 0x20;
const uint VK_LSHIFT = 0xA0;
const uint VK_A = 0x41;

// 1. Solo Left Alt tap triggers Tapped and sets MaskAltUp = true
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    var d = s.OnKey(VK_LALT, true);
    Assert(d.StartHoldTimer && !d.FireTap && !d.MaskAltUp, "solo Left Alt down starts hold timer");
    var u = s.OnKey(VK_LALT, false);
    Assert(u.FireTap && u.CancelHoldTimer && u.MaskAltUp && !u.FireHoldEnd, "solo Left Alt up fires tap + MaskAltUp");
}

// 2. Solo Left Alt hold (>= 400ms) triggers HoldStarted, then HoldEnded + MaskAltUp on release
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    s.OnKey(VK_LALT, true);
    Assert(s.OnHoldTimerFired(), "hold timer fires while down");
    var u = s.OnKey(VK_LALT, false);
    Assert(u.FireHoldEnd && u.MaskAltUp && !u.FireTap, "hold end masks Alt up");
}

// 3. Alt+Tab, Alt+F4, Alt+A, Alt+Shift never trigger voice and never mask Alt up
foreach (var other in new[] { VK_TAB, VK_F4, VK_A, VK_LSHIFT })
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    s.OnKey(VK_LALT, true);
    var k = s.OnKey(other, true);
    Assert(k.CancelHoldTimer && !k.FireTap && !k.FireHoldAbort, $"Alt+{other:X} cancels");
    s.OnKey(other, false);
    var u = s.OnKey(VK_LALT, false);
    Assert(!u.FireTap && !u.FireHoldEnd && !u.MaskAltUp, $"Alt+{other:X} up does not trigger or mask");
}

// 4. Ctrl+Alt+Space (Ctrl pressed BEFORE Alt) never triggers voice
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    s.OnKey(VK_LCTRL, true);
    var altDown = s.OnKey(VK_LALT, true);
    Assert(!altDown.StartHoldTimer, "Alt down while Ctrl held does not start timer");
    s.OnKey(VK_SPACE, true);
    s.OnKey(VK_SPACE, false);
    var altUp = s.OnKey(VK_LALT, false);
    Assert(!altUp.FireTap && !altUp.MaskAltUp, "Alt up in Ctrl+Alt+Space does not trigger");
    s.OnKey(VK_LCTRL, false);
}

// 5. Alt+mouse click and Alt+wheel never trigger voice
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    s.OnKey(VK_LALT, true);
    var m = s.OnMouseButton(1, true);
    Assert(m.CancelHoldTimer, "Alt+click cancels");
    s.OnMouseButton(1, false);
    var u = s.OnKey(VK_LALT, false);
    Assert(!u.FireTap && !u.MaskAltUp, "Alt up after click does not trigger");

    s.OnKey(VK_LALT, true);
    s.OnMouseWheel();
    var u2 = s.OnKey(VK_LALT, false);
    Assert(!u2.FireTap && !u2.MaskAltUp, "Alt up after wheel does not trigger");
}

// 6. Right Alt (AltGr: fake LCtrl + RAlt) does not trigger Left Alt
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    Assert(!s.OnKey(VK_LCTRL, true, VoiceKeyState.AltGrFakeCtrlScanCode).StartHoldTimer, "AltGr fake LCtrl ignored");
    Assert(!s.OnKey(VK_RALT, true).StartHoldTimer, "Right Alt ignored when watching Left Alt");
    Assert(!s.OnKey(VK_RALT, false).FireTap, "Right Alt up ignored");
    s.OnKey(VK_LCTRL, false, VoiceKeyState.AltGrFakeCtrlScanCode);
}

// 7. Hold aborted by key or mouse during hold
{
    var s = new VoiceKeyState();
    s.Reset(VK_LALT);
    s.OnKey(VK_LALT, true);
    Assert(s.OnHoldTimerFired(), "hold started");
    var abort = s.OnKey(VK_A, true);
    Assert(abort.FireHoldAbort, "key during hold aborts");
    s.OnKey(VK_A, false);
    var u = s.OnKey(VK_LALT, false);
    Assert(!u.FireHoldEnd && !u.FireTap && !u.MaskAltUp, "release after abort does nothing");
}

// 8. Left Ctrl does NOT set MaskAltUp
{
    var s = new VoiceKeyState();
    s.Reset(VK_LCTRL);
    s.OnKey(VK_LCTRL, true);
    var u = s.OnKey(VK_LCTRL, false);
    Assert(u.FireTap && !u.MaskAltUp, "Left Ctrl tap does not mask Alt");
}

// 9. Legacy user migration tests
{
    // Legacy user with old default LeftCtrl -> migrates to LeftAlt + sets one-time notice
    int sd = 1; string l = "Ctrl+Alt+Space"; string v = "LeftCtrl"; bool chosen = false; bool notice = false;
    Assert(ShortcutMigration.Apply(ref sd, ref l, ref v, ref chosen, ref notice), "legacy default migrates");
    Assert(sd == 2 && v == "LeftAlt" && notice && !chosen, "migrated to LeftAlt with notice");

    // Second run is a no-op
    notice = false;
    Assert(!ShortcutMigration.Apply(ref sd, ref l, ref v, ref chosen, ref notice), "already migrated is no-op");
    Assert(!notice, "notice not re-armed");

    // Legacy user who explicitly picked RightAlt -> stays RightAlt, marked user-chosen, no notice
    sd = 1; v = "RightAlt"; chosen = false; notice = false;
    ShortcutMigration.Apply(ref sd, ref l, ref v, ref chosen, ref notice);
    Assert(v == "RightAlt" && chosen && !notice, "custom RightAlt kept");

    // User who explicitly chose LeftCtrl (VoiceKeyUserChosen = true) -> stays LeftCtrl, no notice
    sd = 1; v = "LeftCtrl"; chosen = true; notice = false;
    ShortcutMigration.Apply(ref sd, ref l, ref v, ref chosen, ref notice);
    Assert(v == "LeftCtrl" && chosen && !notice, "explicit LeftCtrl kept");

    // Legacy user with Off -> stays Off, no notice
    sd = 1; v = "Off"; chosen = false; notice = false;
    ShortcutMigration.Apply(ref sd, ref l, ref v, ref chosen, ref notice);
    Assert(v == "Off" && chosen && !notice, "Off kept");
}

// 10. Point shots off by default (2026-12-24): an old file's true turns off once; a later pick stays
{
    int pmd = 0; bool shots = true, clicks = true;
    Assert(PointMarkMigration.Apply(ref pmd, ref shots, ref clicks) && !shots && !clicks && pmd == 1, "old file with true turns off");
    shots = true;
    Assert(!PointMarkMigration.Apply(ref pmd, ref shots, ref clicks) && shots && !clicks, "user turns words on after migrating: stays on");
    pmd = 0; shots = false; clicks = false;
    Assert(PointMarkMigration.Apply(ref pmd, ref shots, ref clicks) && !shots && !clicks, "old file already off stays off");
}

// 11. Mars Voice endpoint: a final its gate closed on 2 s of silence is sent once the pause has passed since the speech
//     ended, even while the microphone still hears a noisy room (the 7.5 s waits of 2026-12-24); new words cancel it.
{
    var j = new UtteranceJoiner();
    j.Reset(2);
    j.Commit("打开计算器");
    j.Hear(0.12); j.Hear(0.9); // the room is loud right now
    Assert(!j.Due(DateTime.UtcNow, out _), "without an endpoint a loud room holds the take");
    j.Endpoint();
    Assert(j.Due(DateTime.UtcNow.AddSeconds(0.1), out var q) && q > 2, "an endpoint sends it once 2 s have passed since the speech ended");
    j.Partial("算一下");
    Assert(!j.Due(DateTime.UtcNow.AddSeconds(0.1), out _), "new words cancel the endpoint");
    j.Commit("算一下"); j.Endpoint();
    Assert(j.Take() == "打开计算器，算一下", "the take joins both sentences (a comma between unpunctuated ones, Join)");
}

// 12. The pause is counted in audio heard (2026-12-28: audio held up 3 s made "他。他现在。读。屏幕。上的。" look like a
//     finished sentence): seconds without any audio are no quiet; quiet chunks are, at their own length.
{
    var j = new UtteranceJoiner();
    j.Reset(2);
    j.Commit("他现在读屏幕上的");
    j.Hear(0.12); j.Hear(0.9); // speech
    Assert(!j.Due(DateTime.UtcNow.AddSeconds(3), out var q0) && q0 < 0.5, "3 s with no audio at all: no quiet, the half sentence waits");
    for (var i = 0; i < 15; i++) j.Hear(0.12);
    Assert(!j.Due(DateTime.UtcNow, out _), "1.5 s of quiet audio is under the 2 s pause");
    for (var i = 0; i < 6; i++) j.Hear(0.12);
    Assert(j.Due(DateTime.UtcNow, out var q1) && q1 > 2, "2.1 s of quiet audio sends it");
    j.Take();
    j.Commit("清空屏幕"); j.Hear(0.9);
    for (var i = 0; i < 21; i++) j.Hear(0.12, 0.1);
    Assert(j.Due(DateTime.UtcNow, out _), "a normal pause: 21 quiet chunks of 100 ms send it, as 2.1 s of clock time did");
    j.Take();
    j.Commit("打开记事本"); j.Hear(0.9); j.Hear(0.12, 2.1);
    Assert(j.Due(DateTime.UtcNow, out _), "chunk lengths count, not chunk numbers (a 2.1 s chunk)");
}

Console.WriteLine("PASS: all 12 VoiceKeyState + ShortcutMigration + PointMarkMigration + UtteranceJoiner test groups passed");
