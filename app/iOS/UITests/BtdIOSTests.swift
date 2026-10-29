import XCTest

@MainActor final class BtdIOSTests: XCTestCase {
    func testDemoCaptureEditStageAndTabsWithoutScores() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--demo"]
        app.launch()
        XCTAssertTrue(app.buttons["Add task"].waitForExistence(timeout: 15))
        XCTAssertEqual(app.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", "Priority [0-9]+ of 100")).count, 0)
        app.buttons["Add task"].tap()
        let capture = app.textFields["captureField"]
        XCTAssertTrue(capture.waitForExistence(timeout: 5))
        capture.tap(); capture.typeText("Synthetic phone task !! due:today #test")
        app.buttons["capture.save"].tap()
        let title = app.buttons["Synthetic phone task"]
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        app.buttons["Backlog: Synthetic phone task"].tap()
        XCTAssertTrue(app.buttons["To do: Synthetic phone task"].waitForExistence(timeout: 5))
        attach(app, "iPhone task feed without scores")
        title.tap()
        let editor = app.textFields["editTitle"]
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        let notes = app.textViews["editNotes"]
        notes.tap(); notes.typeText("Synthetic offline notes")
        attach(app, "iPhone shared task editor")
        app.buttons["edit.save"].tap()
        XCTAssertTrue(app.buttons["Synthetic phone task"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Tasks"].tap()
        XCTAssertTrue(app.searchFields.firstMatch.waitForExistence(timeout: 5))
        app.buttons["Board"].tap()
        let doneStage = app.staticTexts["board.stage.done"]
        for _ in 0..<5 where !doneStage.exists { app.swipeUp() }
        XCTAssertTrue(doneStage.waitForExistence(timeout: 5))
        app.tabBars.buttons["Calendar"].tap()
        XCTAssertTrue(app.datePickers.firstMatch.waitForExistence(timeout: 5))
        app.tabBars.buttons["Screen time"].tap()
        XCTAssertTrue(app.staticTexts["On the Mac"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Categories"].waitForExistence(timeout: 5))
        attach(app, "iPhone Mac activity reader")
        app.buttons["Week"].tap()
        XCTAssertTrue(app.staticTexts["Recent days"].waitForExistence(timeout: 5))
        app.tabBars.buttons["Analytics"].tap()
        XCTAssertTrue(app.staticTexts["Completion rate"].waitForExistence(timeout: 5))
        app.buttons["Settings"].tap()
        XCTAssertTrue(app.staticTexts["Demo account"].firstMatch.waitForExistence(timeout: 5))
        attach(app, "iPhone categorized settings")
    }
    func testLocalLoginOfflineQueueAndRelaunch() async throws {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-test"]
        app.launch()
        // A fresh isolated simulator is used by scripts/test-ios.ts.
        let server = app.textFields["login.server"]
        XCTAssertTrue(server.waitForExistence(timeout: 10))
        let address = server.value as? String ?? ""
        guard address.hasPrefix("http://127.0.0.1:") else { throw XCTSkip("Run bun run test:ios for the isolated synthetic server") }
        app.textFields["login.username"].tap(); app.textFields["login.username"].typeText("synthetic-owner")
        app.secureTextFields["login.password"].tap(); app.secureTextFields["login.password"].typeText("synthetic-password")
        app.buttons["login.submit"].tap()
        XCTAssertTrue(app.buttons["Add task"].waitForExistence(timeout: 20))
        app.buttons["Add task"].tap()
        let field = app.textFields["captureField"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap(); field.typeText("Persisted iPhone fixture !! due:today")
        app.buttons["capture.save"].tap()
        XCTAssertTrue(app.buttons["Persisted iPhone fixture"].waitForExistence(timeout: 8))
        FileHandle.standardOutput.write(Data("BTD_IOS_TAKE_OFFLINE\n".utf8))
        try await waitForServer(address, online: false)
        app.buttons["Add task"].tap()
        let offline = app.textFields["captureField"]
        XCTAssertTrue(offline.waitForExistence(timeout: 5))
        offline.tap(); offline.typeText("Queued offline iPhone fixture !! due:today")
        app.buttons["capture.save"].tap()
        XCTAssertTrue(app.buttons["Queued offline iPhone fixture"].waitForExistence(timeout: 8))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["Queued offline iPhone fixture"].waitForExistence(timeout: 15))
        FileHandle.standardOutput.write(Data("BTD_IOS_RESTORE_SERVER\n".utf8))
        try await waitForServer(address, online: true)
        app.buttons["Sync"].tap()
        XCTAssertTrue(app.buttons["Persisted iPhone fixture"].waitForExistence(timeout: 15))
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "iPhone local task after relaunch"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    private func attach(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
    }
    private func waitForServer(_ address: String, online: Bool) async throws {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 0.5
        let session = URLSession(configuration: config)
        for _ in 0..<60 {
            let available: Bool
            do { let (_, response) = try await session.data(from: URL(string: address + "/healthz")!); available = (response as? HTTPURLResponse)?.statusCode == 200 }
            catch { available = false }
            if available == online { return }
            try await Task.sleep(for: .milliseconds(100))
        }
        throw NSError(domain: "btd.ui", code: 1, userInfo: [NSLocalizedDescriptionKey: "Synthetic server did not reach expected state"])
    }

}
