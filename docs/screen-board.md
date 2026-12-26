# Writing on the screen (screen board)

Ask OpenSkydive to work on the page in front of you, and it writes on your screen like a teacher at a
whiteboard: it circles the right option, writes each answer next to its blank, writes the working in the empty
space beside the page, and draws figures (axes with a line and an open point, polygons, arcs, angle marks) in
white, blue, yellow or green. Nothing on the page is clicked or typed, the writing never takes the keyboard
or the mouse, and clicks pass straight through it.

## Try it

Open a page (a PDF, a web page, a worksheet in any app) with some empty space beside it, then say or type:

| Say | What appears |
|---|---|
| 做这张试卷 / "Solve this page" | Each answer next to its blank, the chosen option circled. |
| 讲一下第 2 题，并把它的图像画出来 / "Explain question 2 and draw its graph" | Numbered working beside the page, then the graph: axes, the line, an open point where the function is not defined. |
| 把第 1 题的图画出来，并写出解题过程 / "Draw the figure for question 1 and write the solution" | The figure (a regular hexagon and a square, the arc, the angle marked 150°) with the working under it. |
| 帮我批注这页英语：把答案写在空格旁边，圈出意思是 very tired 的词，划出主旨句 / "Annotate this page: answers by the blanks, circle the word meaning very tired, underline the main idea" | Answers by the blanks, the word circled, the sentence underlined. |
| 擦掉 / "Clear" | The writing goes away at once (no model is asked). |

What it looks like (real runs on a MacBook Air with the default model, on practice pages written for these tests):

| 做这张试卷 | 讲一下第2题，并把它的图像画出来 | 把第1题的图画出来，并写出解题过程 |
|---|---|---|
| ![Answers on their blanks, C in the brackets, option C circled](images/screen-board-solve.png) | ![Working, axes, the line and the open point, option B circled and B in the brackets](images/screen-board-explain.png) | ![Hexagon, square, arc and the 150° mark, with the working](images/screen-board-geometry.png) |

| 帮我批注这页英语：… | 擦掉 |
|---|---|
| ![Answers on the blanks, "exhausted" circled, the main idea underlined](images/screen-board-english.png) | ![The same page after 擦掉: the writing is gone](images/screen-board-clear.png) |

The writing stays until you clear it. Three ways:

- Say or type **擦掉**, **清除**, **全部擦掉** or **clear** in the command bar.
- Press **Esc** anywhere (the key still reaches the app you are in).
- Scroll or move the page: the writing would no longer sit where it belongs, so it is cleared and the command
  bar says why ("页面滚动了，屏幕上的书写已清除。再说一次即可重画。"). Say the request again to redraw it.

While another window is in front of the page, the writing is hidden; it comes back when the page is in front
again, unchanged. A very small scroll (less than about 12 points on a Mac, 12 pixels on Windows) does not clear
it: the writing moves with the page.

Requests about a page or a question (做这张试卷, 讲一下这题, 第 3 题怎么做, 把这题的图画出来, solve this page,
explain question 2, fill in the blanks, annotate this page) use the screen board. Other requests are unchanged:
"打开画图，画一只鹈鹕" still draws in Paint or Notes, and everyday tasks get no extra step.

## How it works

1. **The words** (`src/point/board-words.js`): a request about a paper, a question or writing on the screen
   offers `mark_screen` and adds the board note to the planner's prompt (`src/agent/notes.js`). The same words
   keep a question's figure off the canvas apps (`wantsDraw` in `src/agent/tools.js`). A whole utterance that
   asks to wipe ("擦掉", "清除标注", "clear") is handled in `switchRun` with no model turn
   (`src/point/board-clear.js`).
2. **The look** (`src/point/look.js`, `look-darwin.js`, `look-win32.js`): a built-in run starts with a picture
   of the display under the frontmost ordinary window (not OpenSkydive's own), 1600 pixels wide, sent with the
   request, so the planner reads the page and writes in its first turn (`src/point/board-run.js`). The text with
   it names the coordinate space, the front window and the empty areas, found on a grid of 10-pixel cells that
   are either one flat colour or not. An MCP decider asks for it with `mark_screen` `look: true` and gets the
   picture as an image.
   A password manager's window is painted black before the planner, the OCR or the ink grid reads the picture, and
   its title is left out (`src/point/secret-windows.js`). Only what shows of it is painted; a window in front hides
   it only when that window is surely opaque. When the windows cannot be listed, the picture cannot be painted or
   the window keeps moving, no picture is taken and `mark_screen` answers an error that says so. A password
   manager's panel inside a browser belongs to the browser's window and is not found.
3. **The items** (`src/point/board.js`): one `mark_screen` call with `items` draws a whole answer. Every item has
   a `type` and a `color` (white, blue, yellow, green, red, orange, purple, black):

   | type | fields |
   |---|---|
   | `text` | `x`, `y` (top-left), `text` (lines split by `\n`), `size` (letter height in picture pixels, default 16, at most 30) |
   | `line`, `arrow`, `underline` | `from`, `to` (`[x, y]`), `dashed`; an underline takes `text` (below) |
   | `polyline` | `points` |
   | `circle` | `x`, `y`, `r`, or `rx`, `ry`; takes `text` (below) |
   | `angle` | `x`, `y` (the vertex), `from`, `to` (a point on each ray), `r`, `label` |
   | `arc` | `x`, `y` (the centre), `from`, `to` (its ends; the smaller arc unless `major`), `label`; or `r`, `start`, `end` in degrees |
   | `polygon` | `points`, or `x`, `y`, `r`, `sides`, `rotate` and `labels` (one per vertex, first at the top, counter-clockwise) |
   | `rect` | `x`, `y`, `w`, `h` |
   | `axes` | `x`, `y` (the origin), `unit` (pixels per 1), `xmin`, `xmax`, `ymin`, `ymax`, `xticks`, `yticks`; later items with `on: "axes"` give their coordinates in maths units; for geometry on a grid, a graph of quantities or of a function is a `graph` |
   | `point` | `x`, `y`, `open`, `label`; an open point is filled with the background under it |
   | `graph` | `xname`, `xunit`, `yname`, `yunit`, `points` (`[[x, y], ...]` in the values of the quantities) or `lines` (`[{points, label, color, dashed}]`), `marks` (`[{x, y, label}]`); no place and no size |
   | `track` | `dir` (`down`, `up`, `right`), `name`, `unit`, `stops` (`[{at: value, label}]`), `spans` (`[{from, to, label}]`); a fall, a ride, a number line, a timeline; no place and no size |
   | `star` | not asked of the model: three or more named arrows from one spot (a force diagram) are read into it, and `star.js` draws them from one body with every name clear of the arrows, to scale when two or more names have their numbers |

   Text takes LaTeX or plain maths and shows what a school paper prints (`src/point/mathtext.js`):
   `\sqrt{12}` √12, `\frac{22\pi}{5}` 22π/5, `x^2` x², `y_1` y₁, `\angle BAC` ∠BAC, `\neq` ≠, `\Rightarrow` ⇒,
   `132^\circ` 132°, `\therefore` ∴, `>=` ≥.
4. **Coordinates**: items are in the picture's pixels, or on the 0-1000 grid that the hosted models answer on. A live session
   answers on that grid whatever it is told, with text sizes in pixels, so it is told the grid (`gridOf` in
   `src/point/mark-state.js`); only next to OCR lines that quote frame pixels does it answer in those.
   The service maps each shape's centre to the screen and builds the shape there, so a hexagon stays regular
   whatever the picture's scale: macOS screen points with a top-left origin on the main display, Windows
   physical pixels, any display, any scale (`spaceOf`, tests in `test/board.test.js`).
   Items are read in the picture the planner last saw: a look, or the window picture of `observe` and of an action's
   result (`src/point/mark-run.js`, `picture.js`). A new look is taken as the call arrives (`aim.js`): when the window
   moved or its page scrolled meanwhile, the items move with it (`motion.js`); when the place shows something else, or the
   run has seen no picture at all, nothing is drawn and the planner gets the new picture, once. The usual slips are put
   right first (`tidy-items.js`: `shape` for `type`, a rect given as `from` and `to`, a `label` on a box, which becomes
   words beside it). An item that still cannot be drawn sends the whole call back: part of a drawing is never shown as all
   of it. A `rect`, `line` or `arrow` takes `text` as well (`snap-marks.js`), and a note without `x` and `y`, or one that
   covers print, is broken into lines in the nearest free space (`place-note.js`). A page
   with no free space at all: the words go on a plate right by their mark, never over the marked words.
   **Legibility** (`src/point/legible.js`) comes last, measured on the page's own pixels under each mark: text keeps a
   contrast of at least 4.5:1 (7:1 on a dark page) and a line 3:1, by a darker or lighter tone of the asked colour, one
   tone for a mark and its words. On a photo or a pattern the text gets a plate and the line a casing. Marks on a page
   are at least 3.4 points wide and sentences 16 points high where there is room.

   A run of the built-in agent ends as done only when this holds: something was drawn if its answer says so, the words
   the user asked for are drawn too ("标注并分析"), and none of them is reported over print. It is told once what is
   missing, then ends as not finished.
5. **On the words** (`src/point/snap.js`): the look's words are recognized on the device while the planner thinks
   (Apple Vision, `src/point/ocr-darwin.js`; Windows.Media.Ocr, `src/point/ocr-win32.js`; 0.3-0.9 s a look, so items
   wait 0 ms in practice, at most 3 s). A circle or underline with `text` (the printed words it marks: "exhausted",
   "C", a sentence) is drawn on them, and may leave its coordinates out when the text is printed once; a choice letter
   goes round the printed option label ("B.") rather than the same letter inside a question; when recognition did
   not read that label, the circle stays where the planner put it. A circle beside a label read together with its
   choice ("B. 去掉点 (1, 2) …") goes round the label's share of it. A one-letter answer ("B") goes into the empty
   brackets of its question ("的图像是（　）"), also when recognition read the pair as one piece or missed the ")". Without `text`, a small
   circle goes round the word at its centre and an underline goes under the printed line it was drawn on, from the
   first to the last word it covers. A sentence the planner filled in is found by its first and last words; one that
   wraps gets one stroke per printed row, also under a blank inside it. Words recognition misread or split
   ("growing" as "groy 、 l-ng") are matched letter by letter. An underline of five or more words that starts a
   sentence runs on to the sentence's end, and underlines that continue one another (a sentence given one item per
   line) become one, in the first one's colour (`src/point/snap-sentence.js`).
6. **Placement** before anything shows (`src/point/check.js`, `place.js`): a text block that covers print is
   nudged a few points off it, or moved into the nearest empty area that holds it; a one-line answer goes onto the
   blank it was meant for (an underline with nothing printed above it), centred and standing on the line, also when
   text follows the blank ("____°。"), when it slid one line down or up, or when the planner wrote a numbered list
   beside the page ("1. started", "2. watered": the blanks in reading order). A figure's own labels stay put. Working
   that starts in an empty area and runs onto the page is set smaller to fit (down to three quarters). A block over print that cannot be moved, a block over another block or over the axes, and an item
   off the picture are named to the planner, which may send the board once more with `clear: true` (once per
   look; after that the board stays as drawn).
   Figures keep their shape (`src/point/figure.js`, `labels.js`): the 0-1000 grid is wider than tall on most
   screens, so a figure (polygons and arcs with the points, lines and short labels on them) is rescaled about its
   centre to one unit both ways, shrinking as a whole rather than one way; an arc by points runs from one to the
   other even when the planner's two radii differ a little. A figure or a pair of axes that runs into the working
   moves off it (shrinking a little when the window ends), and each label (a shape's own words, or a short text in
   a figure) moves to the nearest spot that touches no stroke, point or other text, never onto print or another
   background; a point's label stays by its point.
   Working and figures given as data (`graph`, `track`) are laid out before anything is drawn
   (`src/point/lay-out.js`): the free area of the window is found first, clear of print, of the browser's toolbar and
   of OpenSkydive's own windows, and divided between the words and the figures. The letters are as large as the room
   allows, from 14 points up to the size of the page's own print and at most 30; of the ways to divide the area, the
   one with the largest letters and figures and the fewest wrapped lines wins. The planner's own places and sizes are
   not used for them. `chart.js` works out one scale per axis, the axes, the numbers of the given points and their
   dashed guides, so a line starts and ends on the axes when its values say so; `track.js` spaces the stops by value.
   A point the page asks to have marked on it (`asked-place.js`) is taken from the hand-drawn line when the working
   gives its value; a track without that point goes back. A fall or a throw without a stretch gets the way its working
   ends with ("45 m − 20 m = 25 m").
   With no free area the drawing takes the part of the window with the least print, on a plate of the page's colour.
   `axes` with a line whose ranges differ more than 2.5 times, or whose names carry units, are drawn as a `graph`; a
   graph drawn by hand from strokes is read back into its data when every corner has its numbers beside it, and a graph
   or a row of places that cannot be read goes back to the planner, twice at most (`hand-drawn.js`). Any other figure
   drawn by hand beside working of three lines or more keeps its strokes and is placed and sized as one block
   (`sketch.js`). A line with a formula breaks after a comma, before the formula or before a later equals sign
   (`set-line.js`); a break the planner put inside a sentence or before a unit is undone, and blank lines between steps are
   half a line. Data without a `type` is known by its fields: points
   with named axes are a graph, `stops` a track. An axis without a name or a unit takes them from the graph's title, the page's print
   or the one unit its values are printed with; a track without a direction goes the way the request says; working without the figure
   that was asked for goes back once, and when the planner then says nothing, its last drawing is drawn as it was. Nothing
   is laid out under another app's window that lies over the page. Places on the way up or down given as times go back once, since they
   would stand equally far apart.
   What planners leave out of a figure is filled in only from what the call or the page says. Plain lines with numbers by
   them are axes too; a line whose corners carry their values ("(10, 2)") is a graph of those values, and a number line drawn
   by hand is a `track` when its places fit its numbers. A unit fits what its axis is of (a speed takes no "m"), and a track
   takes its unit from the name, the labels or the print. A straight line of plain numbers shows where it meets the axes,
   not its own two ends. In a figure of forces plain lines from one spot are arrows; arrows without ends go back once, then
   point the way their names say. A label in a sketch keeps off the strokes, and one that wraps keeps a value whole
   ("v=10 m/s"). A sketch grows up to 260 points, an upright track up to the height of its room.
   Working whose own sums do not hold ("400/10 = 20 m") goes back once with both sides worked out (`sums.js`); only plain
   numbers are checked, a side with a letter in it is not. So does working that never gets to a value the page asks for. So does a graph whose points are places in the picture, and a fall whose stops are its times over again. Tracks that are only a graph's axes over again go into the graph (`fold-axes.js`); two axes without their line go back. So do a graph over time that does not begin at time 0 and a track whose places are not the ones the working has (`figure-truth.js`). A track whose every stop names its place ("h=5m", "h=20m", "h=45m") is drawn at those places; a name that gives another place than its own ("ymax = 45" at 40) goes back. One refusal names every fault. Arrows end to end with times beside them ("t=1s") are a track of the places the working gives for these times (`hand-path.js`); without such places they go back.
  A fall or a throw whose track is given by its times, or at places that are not the working's, gets the places its own
  working has for these times (`time-places.js`), so it is not sent back for them; places named only by their numbers get their times. Loose upright arrows beside working that has such places go back. A line of a few small numbers where a graph was asked for is that
   graph, and arrows drawn along a line are asked for as a track. Axis names left out come from the graph's title, from
   "X changes with Y" in the page's words, or from the units printed with the values (`axis-names.js`).
   A call after a refused one keeps the working of the first when it brings none (`kept-working.js`). The figure's own
   heading, a number the working already gives and a frame drawn round the answer area are left out; the working's
   conclusion is not written a second time unless it has a blank of its own. The edges of windows are no blanks.
   An answer to a printed choice question goes in its brackets as the letter, however it was given: a ring round the
   choice, the choice's own words, the letter at a rough spot, or the last line of the working (`choice-answer.js`).
   Brackets recognition read nothing of are found by their ink, between the question and its choices (`inkPair` in
   `snap-bracket.js`; Windows reads no word on a line that holds only an empty pair). Working for the only question
   on the page that answers none of its choices goes back once. When a ring, a letter or a line is on one choice and the
   working ends with another, the working counts.
   A request starts on a clean screen: the run clears earlier writing before its look, so the picture never shows
   the last answers as part of the page; a call that repeats most of the last call's words replaces that board.
   What the planner leaves beside its answer goes (`stray-items.js`): a box round its own letter, a "1." alone, "(see
   figure)" on the question. A figure that was asked for and is missing goes back twice, then the reply says that it is not
   finished.
7. **The event**: one call is one `mark` event on `GET /events`:
   `{type: "mark", shape: "board", x, y, clear?, board: {id, paths: [{pts, color, width, fill?, fillColor?, dash?, item}], texts: [{x, y, lines, color, size, item}], anchor?}}`.
   A wipe alone is `{type: "mark", shape: "board", clear: true}`. Rings and pen strokes (`shape` ring, box,
   arrow, underline, cross, check, freehand) are unchanged (docs/point-shots.md).
8. **The apps** draw it and keep it with its page:
   - macOS `BoardModel.swift`, `BoardOverlay.swift`, `BoardWatch.swift`: one click-through, non-activating panel
     per display; items fade in about 70 ms apart; text in the system font with a soft halo (dark under light
     colours, light under dark ones).
   - Windows `BoardModel.cs`, `BoardOverlay.cs`, `BoardLayered.cs`, `BoardWatch.cs`: one layered, topmost,
     never-activated window per drawing, drawn with Win2D in physical pixels.
   - While a board is up, the result card keeps off it (`BoardKeepOut.swift`, `BoardKeepOut.cs`): of where it
     would go, the screen's sides at that height, its corners and its bottom middle, it takes the spot that covers
     the least writing, then the least of the page's printed lines (the board's `print`: each recognized line inside
     the window, global coordinates), then the least of the anchor window. When every spot still covers writing or
     print, the closed card becomes a one-line capsule (the reply cut short) and is placed again at that size.
     Without a board it goes where it always did.
   - The line saying a scroll or a move cleared the board is in the language of the result that wrote it, like
     the result card, whatever the interface language.
   - Both watch the anchor (the front window of the look) four times a second: hidden while another ordinary
     window is in front, cleared when its frame moves by more than 4 points (6 pixels on Windows). Scrolling
     over it clears the board once the net scroll passes 12 points on macOS (global scroll-wheel monitor) or 15
     wheel units on Windows (a low-level mouse hook, installed only while a board is up; a notch is 120); Page
     Up, Page Down, Home, End, Space and the arrow keys clear it while the page is in front; Esc clears it
     anywhere. Nothing is consumed. A board without an anchor (screen coordinates from an MCP agent) stays
     until cleared.

### Why 12 points

A slight scroll moves the drawings with the page: on a Mac by the scroll's own deltas (they are the content's
movement), on Windows by about 100 pixels a notch (120 wheel units) times the window's scale, the step of browsers
and document viewers. Past 12 points the page may have moved otherwise (smooth scrolling, a jump to a page), and an
answer would leave its blank, so the board clears and the bar says why. Windows wheels send 120 per notch (about 100 pixels of page), so one notch always clears;
precision touchpads send small steps and the first 15 units are kept. The measurements are in the test report
of 2026-12-23 (a 6-point scroll and a further 14 points on the Mac; 10 units and a further notch on Windows).

## Testing

- Password managers: `test/secret-windows.test.js`; live with a made-up one, `node test/e2e-secret-windows.js`.
- Unit tests: `test/board.test.js` (maths text, shapes, coordinate mapping on Retina, second and scaled
  displays, the 0-1000 grid, which words offer the board), `test/board-place.test.js` (the look, empty areas,
  placement fixes, one fix request per look, events, the MCP image result, "擦掉" with no model turn),
  `test/board-figure.test.js` (figures to scale, arcs through both ends, labels and axes kept clear), `test/board-lay-out.test.js` (graphs and
  tracks by value, nothing over print, the toolbar or our own windows), `test/board-choice-answer.test.js` and
  `test/board-answer-windows.test.js` (choices, brackets and data as live planners sent them).
- Figure check (`src/point/figure-check.js`, `node bench/board/figure-check.js <session dir> [take...]`): each
  live take's final board against the planner's items: a figure drawn out of proportion (its corner-to-corner
  distances off by more than 3 %), an arc that ends away from the corner it was given, and a label touching a
  stroke, a point or another text, or a figure running into the working. Exits 1 when any take has one.
- Regression pass over recorded rounds (`node bench/board/audit-all.js --root <runs> --out <audits> <session dir>:<name>:<baseline>...`):
  `bench/board/audit.js` on every session dir side by side (six at a time), then only the replay fields that differ
  from each baseline audit. Eight rounds took 15 s against 82 s one after another, with the same `audit.json` files.
- Offline (`bench/board/offline.js`): four practice pages written for this (`bench/board/pages/`), rendered with
  headless Chrome and given to the planner in place of the screen (`OPENSKYDIVE_LOOK_FILE`); the board is laid
  over the page and scored against `bench/board/answers.json`, written before any run.
- Live (`bench/board/live-score.js`): a test Mac and the Windows PC, the app with `--run "<sentence>"`, the
  service's events and `OPENSKYDIVE_BOARD_DUMP=<dir>` (each look and board with its checks).
