import XCTest
@testable import OSDNativeSupport

final class InstancePickTests: XCTestCase {
    func testEmpty() {
        XCTAssertNil(InstancePick.best([]))
    }

    func testTrayHelperListedFirstLosesToMainApp() {
        // 剪映: the tray helper (accessory, no window) and nested services share the main app's id.
        let list = [
            InstanceCandidate(pid: 58568, regular: false, hasWindow: false),
            InstanceCandidate(pid: 41834, regular: true, hasWindow: true),
            InstanceCandidate(pid: 42008, regular: false, hasWindow: false),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }

    func testRegularWithoutWindowBeatsAccessoryWithWindow() {
        let list = [
            InstanceCandidate(pid: 1, regular: false, hasWindow: true),
            InstanceCandidate(pid: 2, regular: true, hasWindow: false),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }

    func testTieKeepsListOrder() {
        let list = [
            InstanceCandidate(pid: 1, regular: true, hasWindow: true),
            InstanceCandidate(pid: 2, regular: true, hasWindow: true),
        ]
        XCTAssertEqual(InstancePick.best(list), 0)
    }

    func testVisibleBeatsHidden() {
        let list = [
            InstanceCandidate(pid: 1, regular: true, hasWindow: false, hidden: true),
            InstanceCandidate(pid: 2, regular: true, hasWindow: false, hidden: false),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }
}

final class InstancePickRegisteredTests: XCTestCase {
    func testRegisteredCopyBeatsAnotherCopyListedFirst() {
        // Two regular browser copies with one bundle id and a window each: a debug-port copy a tool
        // started is listed first; the copy LaunchServices opens for the id is the user's.
        let list = [
            InstanceCandidate(pid: 65718, regular: true, hasWindow: true),
            InstanceCandidate(pid: 53063, regular: true, hasWindow: true, registered: true),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }

    func testRegisteredCopyWithoutWindowStillWins() {
        let list = [
            InstanceCandidate(pid: 1, regular: true, hasWindow: true),
            InstanceCandidate(pid: 2, regular: true, hasWindow: false, registered: true),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }

    func testRegularStillBeatsRegisteredAccessory() {
        let list = [
            InstanceCandidate(pid: 1, regular: false, hasWindow: true, registered: true),
            InstanceCandidate(pid: 2, regular: true, hasWindow: false),
        ]
        XCTAssertEqual(InstancePick.best(list), 1)
    }

    func testSameBundleIgnoresTrailingSlash() {
        XCTAssertTrue(InstancePick.sameBundle(URL(fileURLWithPath: "/Applications/A.app/"), URL(fileURLWithPath: "/Applications/A.app")))
        XCTAssertFalse(InstancePick.sameBundle(URL(fileURLWithPath: "/Applications/A.app"), URL(fileURLWithPath: "/Users/x/Applications/A.app")))
        XCTAssertFalse(InstancePick.sameBundle(nil, URL(fileURLWithPath: "/Applications/A.app")))
    }

    func testAccessibleWindowBeatsOffscreenOnlyInBothOrders() {
        // Headless Chrome can expose an offscreen CG surface (hasWindow: true) with no AX window.
        let headless = InstanceCandidate(pid: 1001, regular: true, hasWindow: true, registered: true, hasAXWindow: false)
        let browser = InstanceCandidate(pid: 1002, regular: true, hasWindow: true, registered: true, hasAXWindow: true)
        XCTAssertEqual(InstancePick.best([headless, browser]), 1)
        XCTAssertEqual(InstancePick.best([browser, headless]), 0)
    }

    func testRegisteredStillBeatsUnregisteredWithAXWindow() {
        let unregistered = InstanceCandidate(pid: 1, regular: true, hasWindow: true, registered: false, hasAXWindow: true)
        let registered = InstanceCandidate(pid: 2, regular: true, hasWindow: false, registered: true, hasAXWindow: false)
        XCTAssertEqual(InstancePick.best([unregistered, registered]), 1)
    }

    func testRegularStillBeatsAccessoryWithAXWindow() {
        let accessory = InstanceCandidate(pid: 1, regular: false, hasWindow: true, registered: true, hasAXWindow: true)
        let regular = InstanceCandidate(pid: 2, regular: true, hasWindow: false, registered: false, hasAXWindow: false)
        XCTAssertEqual(InstancePick.best([accessory, regular]), 1)
    }

    func testFallbackWithoutAXWindowMatchesLegacyRankingForAllPairs() {
        func legacyScore(_ c: InstanceCandidate) -> Int {
            (c.regular ? 8 : 0) + (c.registered ? 4 : 0) + (c.hasWindow ? 2 : 0) + (c.hidden ? 0 : 1)
        }
        var all: [InstanceCandidate] = []
        for mask in 0..<16 {
            all.append(InstanceCandidate(
                pid: Int32(mask + 1),
                regular: (mask & 8) != 0,
                hasWindow: (mask & 2) != 0,
                hidden: (mask & 1) == 0,
                registered: (mask & 4) != 0,
                hasAXWindow: false
            ))
        }
        for a in all {
            for b in all {
                let expected = legacyScore(b) > legacyScore(a) ? 1 : 0
                XCTAssertEqual(InstancePick.best([a, b]), expected)
            }
        }
    }
}
