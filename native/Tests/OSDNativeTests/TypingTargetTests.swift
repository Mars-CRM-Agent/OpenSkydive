import XCTest
@testable import OSDNativeSupport

final class TypingTargetTests: XCTestCase {
    // The 2026-12-21 report: focus on no text field, a search box and a chat's message box in the
    // window. The old search typed into the message box; now nothing is typed.
    func testTwoFieldsAndNoFocusRefuses() {
        XCTAssertNil(TypingTarget.pick(clicked: false, focused: false, fields: 2))
        XCTAssertTrue(TypingTarget.ambiguous(clicked: false, focused: false, fields: 2))
        let r = TypingTarget.refusal(app: "Chat", fields: 2, focusedRole: "AXGroup")
        XCTAssertTrue(r.hasPrefix("nothing was typed"))
        XCTAssertTrue(r.contains("a group, not a text field"))
        XCTAssertTrue(r.contains("Do not repeat this call unchanged"))
    }

    // A click on the search box wins over a focused message box that the click did not move.
    func testTheClickedFieldWinsOverTheFocus() {
        XCTAssertEqual(TypingTarget.pick(clicked: true, focused: true, fields: 2), .clicked)
        XCTAssertEqual(TypingTarget.pick(clicked: true, focused: false, fields: 0), .clicked)
    }

    func testFocusOrTheOnlyFieldStillType() {
        XCTAssertEqual(TypingTarget.pick(clicked: false, focused: true, fields: 3), .focused)
        XCTAssertEqual(TypingTarget.pick(clicked: false, focused: false, fields: 1), .only)
        XCTAssertNil(TypingTarget.pick(clicked: false, focused: false, fields: 0))
        XCTAssertFalse(TypingTarget.ambiguous(clicked: false, focused: false, fields: 0), "keys still go to an app with no field")
    }

    func testNoFocusedElementIsNamed() {
        XCTAssertTrue(TypingTarget.refusal(app: "Chat", fields: 3, focusedRole: "").contains("is on no element"))
    }

    // The 2026-12-21 Numbers take: a click on a cell left the focus on the sheet (a scroll area), and
    // the window has five text fields. Keys go to the grid the click focused; no field is written.
    func testTheGridTheClickFocusedTakesKeys() {
        XCTAssertEqual(TypingTarget.pick(clicked: false, focused: false, fields: 5, clickedFocus: true), .clickedFocus)
        XCTAssertFalse(TypingTarget.ambiguous(clicked: false, focused: false, fields: 5, clickedFocus: true))
        XCTAssertEqual(TypingTarget.pick(clicked: false, focused: false, fields: 1, clickedFocus: true), .clickedFocus, "the grid, not the only field")
        XCTAssertEqual(TypingTarget.pick(clicked: false, focused: true, fields: 5, clickedFocus: true), .focused)
        XCTAssertEqual(TypingTarget.pick(clicked: true, focused: false, fields: 5, clickedFocus: true), .clicked)
    }

    // Without such a click (a new Shortcuts editor focuses its split view) typing is still refused.
    func testFocusNoClickPutStaysRefused() {
        XCTAssertTrue(TypingTarget.ambiguous(clicked: false, focused: false, fields: 2, clickedFocus: false))
        XCTAssertTrue(TypingTarget.clickPutFocus(focusedRole: "AXScrollArea", depth: 2))
        XCTAssertTrue(TypingTarget.clickPutFocus(focusedRole: "AXTable", depth: 0))
        XCTAssertFalse(TypingTarget.clickPutFocus(focusedRole: "AXSplitGroup", depth: 1), "a split view holds the whole editor")
        XCTAssertFalse(TypingTarget.clickPutFocus(focusedRole: "AXWebArea", depth: 1), "a page sends keys to its own focused node")
        XCTAssertFalse(TypingTarget.clickPutFocus(focusedRole: "AXWindow", depth: 3))
        XCTAssertFalse(TypingTarget.clickPutFocus(focusedRole: "AXScrollArea", depth: TypingTarget.maxClickDepth + 1))
        XCTAssertFalse(TypingTarget.clickPutFocus(focusedRole: "", depth: 0))
    }

    // Shortcuts' parameter token dropped "Hello\n" written at once; "Hello" then Return lands.
    func testTrailingLineBreaksAreSplitOff() {
        XCTAssertEqual(TypingTarget.trailingBreaks("Hello\n"), 1)
        XCTAssertEqual(TypingTarget.trailingBreaks("a\nb\n\n"), 2)
        XCTAssertEqual(TypingTarget.trailingBreaks("a\r\n"), 1, "CRLF is one line break")
        XCTAssertNil(TypingTarget.trailingBreaks("a\nb"))
        XCTAssertNil(TypingTarget.trailingBreaks("\n"), "nothing before the break")
        XCTAssertNil(TypingTarget.trailingBreaks("Hello"))
    }
}
