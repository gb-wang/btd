import XCTest

@MainActor final class BtdUITests: XCTestCase {
    func testSidebarIconsAndEmptySpaceNavigate() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.textViews["captureField"].waitForExistence(timeout: 10))

        for page in ["dashboard", "tasks", "calendar", "screenTime", "analytics"] {
            for point in [CGVector(dx: 0.11, dy: 0.5), CGVector(dx: 0.94, dy: 0.5)] {
                app.typeKey(",", modifierFlags: .command)
                XCTAssertTrue(app.buttons["settings.done"].waitForExistence(timeout: 5))
                // Settings already exposes the full row. Page button AX frames
                // can shrink to their text, so use the sidebar's actual width.
                let sidebarRow = app.buttons["nav.settings"].frame
                let row = app.buttons["nav.\(page)"]
                let frame = row.frame
                row.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(
                    dx: sidebarRow.minX + sidebarRow.width * point.dx - frame.minX,
                    dy: frame.height * point.dy
                )).click()
                assertPage(page, in: app)
                XCTAssertFalse(app.buttons["settings.done"].exists)
            }
        }
    }

    func testControlNumbersNavigateFromSearchAndSettings() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.textFields["taskSearch"].waitForExistence(timeout: 10))

        for (number, page) in ["dashboard", "tasks", "calendar", "screenTime", "analytics"].enumerated() {
            app.textFields["taskSearch"].click()
            app.typeKey(String(number + 1), modifierFlags: .control)
            assertPage(page, in: app)
            XCTAssertEqual(app.textFields["taskSearch"].value as? String, "")
            app.typeKey("6", modifierFlags: .control)
            XCTAssertTrue(app.buttons["settings.done"].waitForExistence(timeout: 5))
            app.typeKey(String(number + 1), modifierFlags: .control)
            assertPage(page, in: app)
            XCTAssertFalse(app.buttons["settings.done"].exists)
        }
    }

    private func assertPage(_ page: String, in app: XCUIApplication) {
        let marker: XCUIElement
        switch page {
        case "dashboard": marker = app.textViews["captureField"]
        case "tasks": marker = app.buttons["Task view.List"]
        case "calendar": marker = app.buttons["Next month"]
        case "screenTime": marker = app.buttons["Range.Day"]
        case "analytics": marker = app.staticTexts["Task snapshots and synced completion events"]
        default: XCTFail("Unknown page: \(page)"); return
        }
        XCTAssertTrue(marker.waitForExistence(timeout: 5), "Expected \(page)")
    }

    func testCaptureStageViewsAndCalendar() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.textViews["captureField"].waitForExistence(timeout: 10))
        let capture = app.textViews["captureField"]
        capture.click(); capture.typeText("Synthetic UI task !! due:today")
        app.buttons["Add task"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].waitForExistence(timeout: 5))
        app.buttons["Backlog: Synthetic UI task"].click()
        XCTAssertTrue(app.buttons["To do: Synthetic UI task"].waitForExistence(timeout: 5))
        app.buttons["nav.tasks"].click()
        // Custom glass switchers retain explicit button identities for automation.
        app.buttons["Task view.Board"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].exists)
        app.buttons["Task view.Matrix"].click()
        XCTAssertTrue(app.buttons["Synthetic UI task"].exists)
        app.buttons["nav.calendar"].click()
        XCTAssertTrue(app.buttons["Next month"].waitForExistence(timeout: 5))
        app.buttons["nav.analytics"].click()
        XCTAssertTrue(app.staticTexts["Words"].waitForExistence(timeout: 5))
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "btd analytics"; attachment.lifetime = .keepAlways
        add(attachment)
    }
    func testEditTaskTitle() throws {
        let app = XCUIApplication(); app.launchArguments = ["--demo"]; app.launch()
        app.buttons["Outline the essay"].firstMatch.click()
        app.buttons["dashboard.inspector.open"].click()
        let title = app.textFields["editTitle"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.click(); title.typeKey("a", modifierFlags: .command); title.typeText("Edited synthetic task")
        app.buttons["Save"].click()
        XCTAssertTrue(app.buttons["Edited synthetic task"].waitForExistence(timeout: 5))
    }
}
