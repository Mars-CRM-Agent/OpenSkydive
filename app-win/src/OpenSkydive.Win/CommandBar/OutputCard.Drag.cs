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
    bool dragged, following;

    void WatchDrag()
    {
        cardHost.AddHandler(PointerPressedEvent, new PointerEventHandler(OnCardPointerPressed), true);
        cardHost.AddHandler(PointerMovedEvent, new PointerEventHandler(OnCardPointerMoved), true);
        cardHost.AddHandler(PointerReleasedEvent, new PointerEventHandler((_, _) => EndDrag()), true);
        cardHost.PointerCaptureLost += (_, _) => EndDrag();
    }

    void OnCardPointerPressed(object sender, PointerRoutedEventArgs e)
    {
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) return;
        dragOrigin = e.GetCurrentPoint(cardHost).Position;
        dragged = false;
    }

    void OnCardPointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (following) { onDragMoved?.Invoke(false); return; }
        if (dragOrigin is not { } start || onDragStarted is null) return;
        if (!e.GetCurrentPoint(cardHost).Properties.IsLeftButtonPressed) { dragOrigin = null; return; }
        var cur = e.GetCurrentPoint(cardHost).Position;
        if (Math.Abs(cur.X - start.X) < 5 && Math.Abs(cur.Y - start.Y) < 5) return;
        dragOrigin = null;
        dragged = true;
        following = onDragStarted() && cardHost.CapturePointer(e.Pointer);
        if (following) onDragMoved?.Invoke(false);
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
