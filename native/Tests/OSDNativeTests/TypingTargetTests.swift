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
}
