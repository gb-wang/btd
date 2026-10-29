import XCTest

@MainActor final class ScreenTimeInteractionTests: XCTestCase {
    func testControlQTogglesAndMenuUsesProductName() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["nav.screenTime"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.menuBars.menuBarItems["btd"].exists)
        app.typeKey("q", modifierFlags: .control)
        let hidden = NSPredicate(format: "hittable == false")
        expectation(for: hidden, evaluatedWith: app.windows["btd"])
        waitForExpectations(timeout: 5)
        // The registered Carbon hotkey must also reopen the hidden window.
        app.typeKey("q", modifierFlags: .control)
        let shown = NSPredicate(format: "hittable == true")
        expectation(for: shown, evaluatedWith: app.windows["btd"])
        waitForExpectations(timeout: 5)
        XCTAssertEqual(app.windows.count, 1)
        app.windows["btd"].buttons[XCUIIdentifierCloseWindow].click()
        app.typeKey("q", modifierFlags: .control)
        expectation(for: shown, evaluatedWith: app.windows["btd"])
        waitForExpectations(timeout: 5)
        XCTAssertEqual(app.windows.count, 1)
    }

    func testScreenTimeCategoryAndKeyboardIntervalInspection() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo", "--page=screen-time"]
        app.launch()
        let code = app.buttons["screen.category.code"]
        XCTAssertTrue(code.waitForExistence(timeout: 10))
        code.click()
        XCTAssertTrue(code.isSelected)
        XCTAssertTrue(app.buttons["Show all"].exists)
        app.buttons["Show all"].click()
        XCTAssertFalse(code.isSelected)
        let inspect = app.disclosureTriangles["Inspect an interval"]
        if !inspect.isHittable { app.scrollViews.firstMatch.swipeUp() }
        if inspect.exists {
            // macOS exposes the title and triangle as one AX frame, but only
            // the leading native arrow toggles this disclosure group.
            inspect.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.5)).click()
        } else { app.buttons["Inspect an interval"].click() }
        XCTAssertTrue(app.popUpButtons["screen.interval"].waitForExistence(timeout: 5))
        // Native macOS static text exposes its content as AXValue, not always AXLabel.
        let detail = app.staticTexts.matching(NSPredicate(format:
            "label CONTAINS %@ OR value CONTAINS %@ OR label CONTAINS %@ OR value CONTAINS %@",
            "Apps in this interval", "Apps in this interval", "No recorded activity", "No recorded activity")).firstMatch
        XCTAssertTrue(detail.waitForExistence(timeout: 5))
        let attachment = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
        attachment.name = "native screen time with synthetic data"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
