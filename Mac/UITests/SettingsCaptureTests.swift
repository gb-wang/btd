import XCTest

@MainActor final class SettingsCaptureTests: XCTestCase {
    func testSettingsUsesMainWindowAndPreservesTaskView() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["nav.tasks"].waitForExistence(timeout: 10))
        app.buttons["nav.tasks"].click()
        app.buttons["Task view.Board"].click()
        let mainWindow = app.windows["btd"]
        let originalFrame = mainWindow.frame

        app.buttons["nav.settings"].click()
        XCTAssertTrue(app.staticTexts["Server and account"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.windows.count, 1)
        XCTAssertEqual(app.sheets.count, 0)
        XCTAssertEqual(mainWindow.frame, originalFrame)
        XCTAssertFalse(app.textFields["taskSearch"].exists)

        app.buttons["Sign in with.Username and password"].click()
        XCTAssertTrue(app.textFields["Username"].exists)
        XCTAssertTrue(app.secureTextFields["Password"].exists)
        app.buttons["Sign in with.Access token"].click()
        XCTAssertTrue(app.secureTextFields["Access token"].exists)
        XCTAssertFalse(app.textFields["Username"].exists)
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "settings in main window"
        attachment.lifetime = .keepAlways
        add(attachment)

        app.buttons["settings.done"].click()
        XCTAssertTrue(app.buttons["Task view.Board"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Task view.Board"].isSelected)

        app.typeKey(",", modifierFlags: .command)
        XCTAssertTrue(app.buttons["settings.done"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.windows.count, 1)
        XCTAssertEqual(app.sheets.count, 0)
        app.typeKey(.escape, modifierFlags: [])
        XCTAssertTrue(app.buttons["Task view.Board"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Task view.Board"].isSelected)

        app.typeKey(",", modifierFlags: .command)
        XCTAssertTrue(app.buttons["settings.done"].waitForExistence(timeout: 5))
        app.buttons["nav.dashboard"].click()
        XCTAssertTrue(app.textFields["captureField"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["settings.done"].exists)
    }

    func testGlassSwitchesChangeScreenTimeRangeAndArchive() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["nav.screenTime"].waitForExistence(timeout: 10))
        app.buttons["nav.screenTime"].click()
        for label in ["Week", "Month", "Day"] {
            let segment = app.buttons["Range." + label]
            XCTAssertTrue(segment.waitForExistence(timeout: 5))
            segment.click()
            XCTAssertTrue(segment.isSelected)
        }
        app.buttons["nav.tasks"].click()
        app.buttons["Task view.Archive"].click()
        app.buttons["Archive.Deleted"].click()
        XCTAssertTrue(app.buttons["Archive.Deleted"].isSelected)
        app.buttons["Archive.Done"].click()
        XCTAssertTrue(app.buttons["Archive.Done"].isSelected)
    }
}
