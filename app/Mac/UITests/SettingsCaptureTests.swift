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
        XCTAssertEqual(app.toolbars.buttons.count, 0, "Settings should use Done without a window toolbar back button: \(app.toolbars.debugDescription)")
        XCTAssertEqual(app.windows.count, 1)
        XCTAssertEqual(app.sheets.count, 0)
        XCTAssertEqual(mainWindow.frame, originalFrame)
        XCTAssertFalse(app.textFields["taskSearch"].exists)

        // The Mac signs in with an access token only; passwords work on the web.
        XCTAssertTrue(app.secureTextFields["login.token"].exists)
        XCTAssertFalse(app.textFields["Username"].exists)
        XCTAssertFalse(app.secureTextFields["Password"].exists)
        XCTAssertTrue(app.buttons["Open on the web"].exists)
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "settings in main window"
        attachment.lifetime = .keepAlways
        add(attachment)

        for category in ["general", "focus", "screenTime", "sync", "security", "about", "account"] {
            let row = app.buttons["settings.category." + category]
            XCTAssertTrue(row.exists)
            row.click()
            XCTAssertTrue(row.isSelected)
        }
        XCTAssertTrue(app.descendants(matching: .any)["settings.accountStatus"].exists)
        let categorized = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        categorized.name = "categorized settings account"
        categorized.lifetime = .keepAlways
        add(categorized)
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
        XCTAssertTrue(app.textViews["captureField"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["settings.done"].exists)
    }

    func testOpeningStaleTaskRestoresPriorityWithoutSaving() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        let older = app.descendants(matching: .any)["dashboard.group.olderOverdue"]
        XCTAssertTrue(older.waitForExistence(timeout: 10))
        XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "dashboard.score.")).count, 0)
        let task = app.buttons["Review the archived research outline"]
        XCTAssertTrue(task.waitForExistence(timeout: 5))
        task.click()
        app.buttons["dashboard.inspector.open"].click()
        XCTAssertTrue(app.textFields["editTitle"].waitForExistence(timeout: 5))
        app.buttons["Cancel"].click()
        app.scrollViews.firstMatch.swipeDown()
        XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", "dashboard.score.")).count, 0)
        XCTAssertFalse(older.exists)
        XCTAssertTrue(app.buttons["Review the archived research outline"].exists)
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "stale task priority restored by opening"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testDashboardFeedShowsEveryGroupAndExplainsPriority() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["Tasks.Feed"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Tasks.Feed"].isSelected)
        for group in ["overdue", "doing", "today", "upcoming", "important"] {
            XCTAssertTrue(app.descendants(matching: .any)["dashboard.group." + group].exists)
        }
        app.scrollViews.firstMatch.swipeUp()
        XCTAssertTrue(app.descendants(matching: .any)["dashboard.group.revisit"].exists)
        app.scrollViews.firstMatch.swipeDown()
        XCTAssertTrue(app.buttons["Send the workshop outline"].exists)
        XCTAssertTrue(app.buttons["Plan the accessibility audit"].exists)
        XCTAssertTrue(app.buttons["How the task feed works"].exists)
        app.buttons["How the task feed works"].click()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "Every overdue", "Every overdue")).firstMatch.waitForExistence(timeout: 5))
        app.typeKey(.escape, modifierFlags: [])
        app.buttons["dashboard.figure.Doing"].click()
        XCTAssertTrue(app.buttons["Outline the essay"].exists)
        XCTAssertFalse(app.buttons["Plan the accessibility audit"].exists)
        app.buttons["dashboard.clearFilter"].click()
        XCTAssertTrue(app.buttons["Plan the accessibility audit"].exists)
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "ranked dashboard task feed"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testNavigationRetainsSelectionsAndDashboardShowsRecordedActivity() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["dashboard.screenTotal"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.descendants(matching: .any)["dashboard.screenApp.com.apple.dt.Xcode"].exists)
        app.buttons["nav.tasks"].click()
        app.buttons["Task view.Board"].click()
        app.buttons["nav.screenTime"].click()
        app.buttons["Range.Week"].click()
        app.buttons["nav.dashboard"].click()
        XCTAssertTrue(app.descendants(matching: .any)["dashboard.screenTotal"].exists)
        app.buttons["nav.tasks"].click()
        XCTAssertTrue(app.buttons["Task view.Board"].isSelected)
        app.buttons["nav.screenTime"].click()
        XCTAssertTrue(app.buttons["Range.Week"].isSelected)
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "screen time after repeated navigation"
        attachment.lifetime = .keepAlways
        add(attachment)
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
