import XCTest

@MainActor final class ProjectTimerInteractionTests: XCTestCase {
    func testProjectTimerReplacesCountdownAndExplainsServerRequirement() {
        let app = XCUIApplication()
        app.launchArguments = ["--demo", "-ApplePersistenceIgnoreState", "YES"]
        app.launch()
        app.activate()
        XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 10), "The synthetic preview did not present an application window.")
        let timer = app.buttons["Manage project timer"].firstMatch
        XCTAssertTrue(timer.waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Pomodoro"].exists)
        timer.click()
        let requirement = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "Connect to your server", "Connect to your server")).firstMatch
        XCTAssertTrue(requirement.waitForExistence(timeout: 5))
        let screenshot = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        screenshot.name = "Project timer server requirement — synthetic preview"
        screenshot.lifetime = .keepAlways
        add(screenshot)
        app.buttons["Close"].click()
        XCTAssertTrue(timer.waitForExistence(timeout: 5))
        app.buttons["nav.settings"].click()
        let settings = app.buttons.matching(NSPredicate(format: "label == %@", "Project timer")).firstMatch
        if settings.waitForExistence(timeout: 5) { settings.click() }
        XCTAssertFalse(app.steppers["Focus minutes"].exists)
    }
}
