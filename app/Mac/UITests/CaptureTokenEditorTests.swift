import AppKit
import XCTest

@MainActor final class CaptureTokenEditorTests: XCTestCase {
    private func launchCapture() -> (XCUIApplication, XCUIElement) {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["--demo", "-ApplePersistenceIgnoreState", "YES", "-NSQuitAlwaysKeepsWindows", "NO"]
        app.launch()
        app.typeKey("1", modifierFlags: .control)
        let field = app.textViews["captureField"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.click()
        return (app, field)
    }

    private func copiedSource(_ field: XCUIElement) -> String {
        field.typeKey("a", modifierFlags: .command)
        field.typeKey("c", modifierFlags: .command)
        return NSPasteboard.general.string(forType: .string) ?? ""
    }

    func testSpaceRecognitionCanonicalCopyAndAtomicBackspace() {
        let (app, field) = launchCapture()
        field.typeText("Synthetic atomic capture today ")
        XCTAssertTrue(copiedSource(field).contains("due:"))
        XCTAssertFalse(copiedSource(field).contains("today"))
        field.typeKey(.rightArrow, modifierFlags: []) // collapse selection at end
        field.typeKey(.delete, modifierFlags: []) // trailing space
        field.typeKey(.delete, modifierFlags: []) // whole date attachment
        XCTAssertEqual(copiedSource(field), "Synthetic atomic capture ")
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeText("tomorrow !! ")
        let canonical = copiedSource(field)
        XCTAssertTrue(canonical.contains("due:"))
        XCTAssertTrue(canonical.contains("!!"))
        XCTAssertFalse(canonical.contains("tomorrow"))
        field.typeKey(.rightArrow, modifierFlags: [])
        app.typeKey(.return, modifierFlags: .command)
        XCTAssertTrue(app.buttons["Synthetic atomic capture"].waitForExistence(timeout: 5))
        XCTAssertEqual(field.value as? String, "")
    }

    func testConversionUndoRedoAndForwardDelete() {
        let (app, field) = launchCapture()
        defer { app.terminate() }
        field.typeText("Synthetic undo today ")
        XCTAssertTrue(copiedSource(field).contains("due:"))
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey("z", modifierFlags: .command)
        XCTAssertEqual(copiedSource(field), "Synthetic undo today ")
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey("z", modifierFlags: [.command, .shift])
        XCTAssertTrue(copiedSource(field).contains("due:"))
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey(.leftArrow, modifierFlags: []) // before trailing space
        field.typeKey(.leftArrow, modifierFlags: []) // before attachment
        field.typeKey(.forwardDelete, modifierFlags: [])
        XCTAssertEqual(copiedSource(field), "Synthetic undo  ")
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey("z", modifierFlags: .command)
        XCTAssertTrue(copiedSource(field).contains("due:"))
    }

    func testBlurRecognitionMultilineNotesAndQuietDefault() {
        let (app, field) = launchCapture()
        XCTAssertTrue(app.buttons["Capture syntax help"].exists)
        XCTAssertFalse(app.staticTexts["due:fri  ·  every:1w  ·  !!  ·  #tag"].exists)
        let viewport = app.scrollViews.containing(.textView, identifier: "captureField").firstMatch
        XCTAssertTrue(viewport.exists)
        let frame = viewport.frame
        XCTAssertEqual(frame.height, 36, accuracy: 1)
        field.typeText("Synthetic blur tomorrow")
        app.textFields["taskSearch"].click() // a different first responder completes the phrase
        field.click()
        XCTAssertTrue(copiedSource(field).contains("due:"))
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey(.return, modifierFlags: .option)
        field.typeText("Synthetic note today !! stays literal")
        let canonical = copiedSource(field)
        XCTAssertTrue(canonical.contains("\nSynthetic note today !! stays literal"))
        XCTAssertEqual(viewport.frame.height, frame.height, accuracy: 1)
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey(.return, modifierFlags: [])
        XCTAssertTrue(app.buttons["Synthetic blur"].waitForExistence(timeout: 5))
    }

    func testLowImportanceSurvivesDeletingSeparatorAndTypingSuffix() {
        let (app, field) = launchCapture()
        defer { app.terminate() }
        field.typeText("Synthetic boundary ! ")
        field.typeKey(.delete, modifierFlags: []) // remove editable trailing space
        field.typeText("suffix") // type directly against the attachment
        let canonical = copiedSource(field)
        XCTAssertTrue(canonical.contains(" ! suffix"))
        XCTAssertFalse(canonical.contains("!suffix"))
        field.typeKey(.rightArrow, modifierFlags: [])
        field.typeKey(.return, modifierFlags: .command)
        XCTAssertTrue(app.buttons["Synthetic boundary suffix"].waitForExistence(timeout: 5))
    }

    func testCommandReturnCommitsUncompletedRelativeDate() {
        let (app, field) = launchCapture()
        defer { app.terminate() }
        field.typeText("Synthetic command submit tomorrow") // no completing space or blur
        field.typeKey(.return, modifierFlags: .command)
        XCTAssertTrue(app.buttons["Synthetic command submit"].waitForExistence(timeout: 5))
        XCTAssertEqual(field.value as? String, "")
    }

}
