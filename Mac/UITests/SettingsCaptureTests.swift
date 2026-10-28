import XCTest

/// Temporary capture harness for verifying the Settings glass rendering.
final class SettingsCaptureTests: XCTestCase {
    func testCaptureSettings() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["nav.tasks"].waitForExistence(timeout: 10))
        app.buttons["Settings"].firstMatch.click()
        Thread.sleep(forTimeInterval: 3)
        print("WINDOWS: \(app.windows.allElementsBoundByIndex.map { $0.identifier + "|" + $0.title })")
        print("SETTINGS TEXT: \(app.staticTexts.matching(identifier: "Settings").count)")
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "settings-glass"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
