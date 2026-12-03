import XCTest

@MainActor
class UITestCase: XCTestCase {
    var app: XCUIApplication!

    override func setUp() async throws {
        continueAfterFailure = false
        app = XCUIApplication()
    }

    func launch(_ state: String) {
        app.launchArguments = ["-JudgeScreenshotState", state]
        app.launch()
    }

    func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @discardableResult
    func wait(_ element: XCUIElement, exists: Bool = true, timeout: TimeInterval = 10) -> Bool {
        let predicate = NSPredicate(format: "exists == %@", NSNumber(value: exists))
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: timeout) == .completed
    }

    func waitForFocus(_ element: XCUIElement) -> Bool {
        let predicate = NSPredicate(format: "hasKeyboardFocus == true")
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: 10) == .completed
    }

    /// Waits until the keyboard has risen into view and stopped moving. The keyboard exists
    /// before it slides in, and a box that rides it keeps moving until then.
    func waitForKeyboardSettled(timeout: TimeInterval = 10) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        var last = CGRect.null
        var steady = 0
        while Date() < end {
            Thread.sleep(forTimeInterval: 0.1)
            guard keyboard.exists else { steady = 0; continue }
            let now = keyboard.frame
            let shown = now.minY < app.frame.height - now.height / 2
            steady = shown && now == last ? steady + 1 : 0
            last = now
            if steady >= 4 { return true }
        }
        return false
    }

    /// Waits until the element's frame has held still, for things that follow the keyboard with a spring.
    func waitForStill(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        var last = CGRect.null
        var steady = 0
        while Date() < end {
            Thread.sleep(forTimeInterval: 0.1)
            guard element.exists else { steady = 0; continue }
            let now = element.frame
            steady = now == last ? steady + 1 : 0
            last = now
            if steady >= 4 { return true }
        }
        return false
    }

    /// True when the element is still absent after a short time, for checks that nothing happens.
    func staysAbsent(_ element: XCUIElement, for seconds: TimeInterval = 1.5) -> Bool {
        let predicate = NSPredicate(format: "exists == true")
        let expectation = XCTNSPredicateExpectation(predicate: predicate, object: element)
        return XCTWaiter().wait(for: [expectation], timeout: seconds) == .timedOut
    }

    /// Taps the middle of the element without asking it to be hittable first; the animated court keeps the accessibility check from settling.
    func press(_ element: XCUIElement) {
        element.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    var keyboard: XCUIElement { app.keyboards.firstMatch }
}
