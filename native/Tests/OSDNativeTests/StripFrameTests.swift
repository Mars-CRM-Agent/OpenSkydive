import CoreGraphics
import XCTest
@testable import OSDNativeSupport

final class StripFrameTests: XCTestCase {
    private let calculator = CGRect(x: 400, y: 300, width: 230, height: 408)

    func testThumbnailGivesTheWindowsOwnFrame() {
        XCTAssertEqual(StripFrame.real(listed: CGRect(x: 15, y: 562, width: 48, height: 85), own: calculator), calculator)
        let large = CGRect(x: 100, y: 60, width: 1400, height: 900)
        XCTAssertEqual(StripFrame.real(listed: CGRect(x: 15, y: 313, width: 103, height: 148), own: large), large)
    }

    func testSmallWindowKeepsItsListedFrame() {
        XCTAssertEqual(StripFrame.real(listed: calculator, own: calculator), calculator)
        let moving = CGRect(x: 380, y: 290, width: 226, height: 401) // a window still opening
        XCTAssertEqual(StripFrame.real(listed: moving, own: calculator), moving)
    }

    func testLargeWindowIsNeverLookedUp() {
        let listed = CGRect(x: 0, y: 0, width: 500, height: 500)
        XCTAssertFalse(StripFrame.mayBeThumbnail(listed))
        XCTAssertEqual(StripFrame.real(listed: listed, own: CGRect(x: 0, y: 0, width: 1400, height: 900)), listed)
    }

    func testUnknownWindowKeepsItsListedFrame() {
        let listed = CGRect(x: 15, y: 562, width: 48, height: 85)
        XCTAssertEqual(StripFrame.real(listed: listed, own: nil), listed)
    }
}
