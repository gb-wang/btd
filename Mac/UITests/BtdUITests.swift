import XCTest

@MainActor final class BtdUITests: XCTestCase {
    func testCaptureStageViewsAndCalendar() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.textFields["captureField"].waitForExistence(timeout: 10))
        let capture = app.textFields["captureField"]
        capture.click(); capture.typeText("Synthetic UI task !! due:today")
        app.buttons["Add task"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].waitForExistence(timeout: 5))
        app.buttons["Backlog: Synthetic UI task"].click()
        XCTAssertTrue(app.buttons["To do: Synthetic UI task"].waitForExistence(timeout: 5))
        app.buttons["nav.tasks"].click()
        // A segmented Picker on macOS exposes its segments as radio buttons.
        app.radioGroups["taskViewPicker"].radioButtons["Board"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].exists)
        app.radioGroups["taskViewPicker"].radioButtons["Matrix"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].exists)
        app.buttons["nav.calendar"].click()
        XCTAssertTrue(app.buttons["Next month"].waitForExistence(timeout: 5))
        app.buttons["nav.analytics"].click()
        XCTAssertTrue(app.staticTexts["Words"].waitForExistence(timeout: 5))
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = "btd analytics"; attachment.lifetime = .keepAlways
        add(attachment)
    }
    func testEditTaskTitle() throws {
        let app = XCUIApplication(); app.launchArguments = ["--demo"]; app.launch()
        app.buttons["Outline the essay"].firstMatch.click()
        let title = app.textFields["editTitle"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.click(); title.typeKey("a", modifierFlags: .command); title.typeText("Edited synthetic task")
        app.buttons["Save"].click()
        XCTAssertTrue(app.buttons["Edited synthetic task"].waitForExistence(timeout: 5))
    }
}
