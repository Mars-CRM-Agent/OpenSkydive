import XCTest
@testable import OSDNativeSupport

final class ValueTextTests: XCTestCase {
    func testLineBreaksShowAsPilcrows() {
        XCTAssertEqual(ValueText.oneLine("第一行\n苹果"), "第一行 ¶ 苹果")
        XCTAssertEqual(ValueText.oneLine("a\r\nb\n\nc\u{2028}d"), "a ¶ b ¶ ¶ c ¶ d")
    }

    func testEndsAndTabs() {
        XCTAssertEqual(ValueText.oneLine("\n第一行\t苹果\n"), "第一行 苹果")
        XCTAssertEqual(ValueText.oneLine("plain"), "plain")
        XCTAssertEqual(ValueText.oneLine("\u{7}bell"), "bell")
    }
}
