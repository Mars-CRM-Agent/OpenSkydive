import XCTest
@testable import OSDNativeSupport

final class MenuKeyTests: XCTestCase {
    // Photos, macOS 26: "Delete N Photos" is cmd+Backspace (char U+0008, virtual key 51, modifiers 0),
    // "Delete Photo" a bare Backspace (modifiers 8: no Command).
    func testCommandBackspaceMatchesPhotosDeleteItems() {
        let key = MenuKey.parse("cmd+BackSpace")
        XCTAssertEqual(key?.axModifiers, 0)
        XCTAssertEqual(key?.matches(itemChar: "\u{8}", itemVirtualKey: 51, itemModifiers: 0), true)
        XCTAssertEqual(key?.matches(itemChar: "\u{8}", itemVirtualKey: 51, itemModifiers: 8), false)
        // The Mac "delete" key is Backspace.
        XCTAssertEqual(MenuKey.parse("super+Delete")?.matches(itemChar: "\u{8}", itemVirtualKey: 51, itemModifiers: 0), true)
    }

    func testBareBackspaceMatchesOnlyNoCommandItems() {
        let key = MenuKey.parse("BackSpace")
        XCTAssertEqual(key?.bare, true)
        XCTAssertEqual(key?.menuWorthy, true)
        XCTAssertEqual(key?.matches(itemChar: "\u{8}", itemVirtualKey: 51, itemModifiers: 8), true)
        XCTAssertEqual(key?.matches(itemChar: "\u{8}", itemVirtualKey: 51, itemModifiers: 0), false)
    }

    func testModifiersAndCharFallback() {
        let key = MenuKey.parse("cmd+shift+Left")
        XCTAssertEqual(key?.axModifiers, 1)
        XCTAssertEqual(key?.matches(itemChar: "\u{f702}", itemVirtualKey: nil, itemModifiers: 1), true)
        // A letter item that reports virtual key 0 (kVK_ANSI_A) is not a named key.
        XCTAssertEqual(MenuKey.parse("cmd+Return")?.matches(itemChar: "A", itemVirtualKey: 0, itemModifiers: 0), false)
    }

    func testSameKeyIgnoresModifiers() {
        let key = MenuKey.parse("cmd+BackSpace")
        XCTAssertEqual(key?.sameKey(itemChar: "\u{8}", itemVirtualKey: 51), true)
        XCTAssertEqual(key?.sameKey(itemChar: "A", itemVirtualKey: 0), false)
    }

    func testNotMenuKeys() {
        XCTAssertNil(MenuKey.parse("cmd+s"))
        XCTAssertNil(MenuKey.parse("hyper+BackSpace"))
        XCTAssertEqual(MenuKey.parse("Return")?.menuWorthy, false)
        XCTAssertEqual(MenuKey.parse("Down")?.menuWorthy, false)
        XCTAssertEqual(MenuKey.parse("cmd+Down")?.menuWorthy, true)
    }
}
