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
    bool dragged, following;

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
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) { dragOrigin = null; return; }
        var cur = e.GetCurrentPoint(cardHost).Position;
        if (Math.Abs(cur.X - start.X) < 5 && Math.Abs(cur.Y - start.Y) < 5) return;
        dragOrigin = null;
        dragged = true;
        following = onDragStarted(pressInWindow);
        if (!following) return;
        // Without the capture the moves still arrive through the button that holds the pointer.
        cardHost.CapturePointer(e.Pointer);
        onDragMoved?.Invoke(false);
    }

    void EndDrag()
    {
        dragOrigin = null;
        if (!following) return;
        following = false;
        cardHost.ReleasePointerCaptures();
        onDragMoved?.Invoke(true);
    }
}
