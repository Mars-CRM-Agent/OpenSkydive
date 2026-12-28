using Microsoft.UI.Xaml.Input;
using Windows.Foundation;

namespace OpenSkydive.CommandBar;

/// <summary>
/// Dragging the result card (issue #147, as for the command bar in HudWindow.Drag.cs). A press that travels 5 DIP
/// captures the pointer; the card's window follows it while the button is down and stops when the button comes up.
/// It used to hand the drag to Windows (WM_NCLBUTTONDOWN with HTCAPTION), whose move loop could start as if the button
/// were already up and follow the pointer until the next click.
/// </summary>
public sealed partial class OutputCard
{
    Point? dragOrigin;
    Point pressInWindow;
    bool dragged, following, armed;

    /// <summary>Travel that arms a drag (GlassDrag.Arm.cs) before the 5 DIP that start one.</summary>
    const double ArmDip = 1;

    void WatchDrag()
    {
        cardHost.AddHandler(PointerPressedEvent, new PointerEventHandler(OnCardPointerPressed), true);
        cardHost.AddHandler(PointerMovedEvent, new PointerEventHandler(OnCardPointerMoved), true);
        cardHost.AddHandler(PointerReleasedEvent, new PointerEventHandler((_, _) => EndDrag()), true);
        // The header is a button, which holds the pointer from the press: taking it over makes the button lose it, and
        // that loss bubbles up here. Only the card losing its own capture ends a drag.
        cardHost.AddHandler(PointerCaptureLostEvent, new PointerEventHandler((_, e) => { if (e.OriginalSource == cardHost) EndDrag(); }), true);
    }

    void OnCardPointerPressed(object sender, PointerRoutedEventArgs e)
    {
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) return;
        dragOrigin = e.GetCurrentPoint(cardHost).Position;
        // In window content DIPs, so a liquid-glass drag (GlassDrag) moves the window from the press itself.
        pressInWindow = e.GetCurrentPoint(null).Position;
        dragged = false;
    }

    void OnCardPointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (following)
        {
            if (e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) onDragMoved?.Invoke(false); else EndDrag();
            return;
        }
        if (dragOrigin is not { } start || onDragStarted is null) return;
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) { dragOrigin = null; Disarm(); return; }
        var cur = e.GetCurrentPoint(cardHost).Position;
        var dx = Math.Abs(cur.X - start.X);
        var dy = Math.Abs(cur.Y - start.Y);
        if (!armed && (dx >= ArmDip || dy >= ArmDip)) { armed = true; onDragArmed?.Invoke(true); }
        if (dx < 5 && dy < 5) return;
        dragOrigin = null;
        armed = false;
        dragged = true;
        following = onDragStarted(pressInWindow);
        if (!following) return;
        // Without the capture the moves still arrive through the button that holds the pointer.
        cardHost.CapturePointer(e.Pointer);
        onDragMoved?.Invoke(false);
    }

    /// <summary>An armed press that ends without a drag puts the look at rest back.</summary>
    void Disarm()
    {
        if (!armed) return;
        armed = false;
        onDragArmed?.Invoke(false);
    }

    /// <summary>
    /// A click on the header opens or closes the card. The button raises Click before the card's own release handler
    /// disarms, so an armed click (one that travelled 1 DIP) opened the card in the drag look: its first frame at the
    /// new size showed the drag look's square backdrop (ROG run b25). Disarm first, and after an armed press open the
    /// card two frames later, once the look at rest is on screen.
    /// </summary>
    void ToggleAfterDisarm()
    {
        var wasArmed = armed;
        dragOrigin = null;
        Disarm();
        if (!wasArmed) { onToggleExpand(); return; }
        // Two frame ticks: the first may still compose in the frame that carries the restore.
        var ticks = 0;
        void Next(object? s, object a)
        {
            if (++ticks < 2) return;
            Microsoft.UI.Xaml.Media.CompositionTarget.Rendering -= Next;
            onToggleExpand();
        }
        Microsoft.UI.Xaml.Media.CompositionTarget.Rendering += Next;
    }

    void EndDrag()
    {
        dragOrigin = null;
        Disarm();
        if (!following) return;
        following = false;
        cardHost.ReleasePointerCaptures();
        onDragMoved?.Invoke(true);
    }
}
