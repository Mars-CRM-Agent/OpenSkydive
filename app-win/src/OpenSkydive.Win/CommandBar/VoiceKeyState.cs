namespace OpenSkydive.CommandBar;

/// <summary>Outcome of one keyboard, mouse, or timer event in <see cref="VoiceKeyState"/>.</summary>
public readonly record struct VoiceKeyOutcome(
    bool StartHoldTimer = false,
    bool CancelHoldTimer = false,
    bool FireTap = false,
    bool FireHoldEnd = false,
    bool FireHoldAbort = false,
    bool MaskAltUp = false);

/// <summary>
/// Pure state machine for the Windows voice key (Left Alt by default).
/// Only a solo press of the target key triggers voice: any other key held before or pressed during
/// the press (Alt+Tab, Alt+F4, Alt+letter, Ctrl+Alt+Space, Alt+Shift), any mouse click or wheel,
/// or Right Alt / AltGr cancels it. On a solo Alt release, <see cref="VoiceKeyOutcome.MaskAltUp"/>
/// tells the hook to inject a harmless unassigned mask key before Alt-up so Windows does not
/// activate the active window's menu bar or Office Ribbon KeyTips.
/// </summary>
public sealed class VoiceKeyState
{
    public const uint VK_LCONTROL = 0xA2;
    public const uint VK_RCONTROL = 0xA3;
    public const uint VK_LMENU = 0xA4;
    public const uint VK_RMENU = 0xA5;
    /// <summary>AltGr on European layouts injects a fake Left Control with extended scan code 0x21D.</summary>
    public const uint AltGrFakeCtrlScanCode = 0x21D;

    readonly HashSet<uint> heldOtherKeys = [];
    readonly HashSet<uint> heldMouseButtons = [];
    uint targetVk;
    bool down;
    bool holding;
    bool interrupted;

    public uint TargetVk => targetVk;
    public bool IsDown => down;
    public bool IsHolding => holding;

    public void Reset(uint newTargetVk)
    {
        targetVk = newTargetVk;
        down = false;
        holding = false;
        interrupted = false;
        heldOtherKeys.Clear();
        heldMouseButtons.Clear();
    }

    public VoiceKeyOutcome OnKey(uint vk, bool isDown, uint scanCode = 0, bool anyExternalModifierDown = false)
    {
        if (targetVk == 0) return default;
        // Ignore the synthetic Left Control that European AltGr drivers emit before Right Alt.
        if (vk == VK_LCONTROL && scanCode == AltGrFakeCtrlScanCode)
        {
            if (isDown && down) return Interrupt();
            return default;
        }
        if (vk != targetVk)
        {
            if (isDown)
            {
                heldOtherKeys.Add(vk);
                if (down) return Interrupt();
            }
            else
            {
                heldOtherKeys.Remove(vk);
            }
            return default;
        }

        if (isDown)
        {
            if (down || interrupted) return default;
            if (heldOtherKeys.Count > 0 || heldMouseButtons.Count > 0 || anyExternalModifierDown)
            {
                interrupted = true;
                return default;
            }
            down = true;
            return new VoiceKeyOutcome(StartHoldTimer: true);
        }

        // Target key released.
        if (interrupted)
        {
            interrupted = false;
            return default;
        }
        if (!down) return default;

        var wasHolding = holding;
        down = false;
        holding = false;
        var maskAlt = targetVk is VK_LMENU or VK_RMENU;
        return new VoiceKeyOutcome(
            CancelHoldTimer: true,
            FireTap: !wasHolding,
            FireHoldEnd: wasHolding,
            MaskAltUp: maskAlt);
    }

    public VoiceKeyOutcome OnMouseButton(uint buttonId, bool isDown)
    {
        if (targetVk == 0) return default;
        if (isDown)
        {
            heldMouseButtons.Add(buttonId);
            if (down) return Interrupt();
        }
        else
        {
            heldMouseButtons.Remove(buttonId);
        }
        return default;
    }

    public VoiceKeyOutcome OnMouseWheel()
    {
        if (targetVk == 0) return default;
        return down ? Interrupt() : default;
    }

    public bool OnHoldTimerFired()
    {
        if (!down || holding || interrupted) return false;
        holding = true;
        return true;
    }

    VoiceKeyOutcome Interrupt()
    {
        var wasHolding = holding;
        down = false;
        holding = false;
        interrupted = true;
        return new VoiceKeyOutcome(CancelHoldTimer: true, FireHoldAbort: wasHolding);
    }
}
