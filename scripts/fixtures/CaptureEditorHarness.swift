// Synthetic AppKit regression fixture. Run ./scripts/test-macos-capture-editor.sh
// Compiles the shipping editor and links the preview-built BtdKit/BtdUI.
import AppKit
import SwiftUI
import BtdKit
import BtdUI
typealias Priority = TaskColors

enum Linear {
    static let ink = Color.white
    static let silver = Color.gray
    static let quiet = Color.gray
}

@main struct Harness {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 100), styleMask: [.titled], backing: .buffered, defer: false)
        var bound = ""
        let editor = CaptureTokenEditor(text: Binding(get: { bound }, set: { bound = $0 }), focusRequest: 0, onSubmit: {})
        let coordinator = editor.makeCoordinator()
        let actions = CaptureEditorActions()
        actions.coordinator = coordinator
        let view = CaptureTextView(frame: NSRect(x: 0, y: 0, width: 600, height: 100))
        view.allowsUndo = true
        view.isRichText = true
        view.delegate = coordinator
        coordinator.view = view
        window.contentView = view
        window.makeFirstResponder(view)
        func settle() { RunLoop.main.run(until: Date().addingTimeInterval(0.03)) }
        func expect(_ ok: @autoclosure () -> Bool, _ message: String) { if !ok() { fatalError(message + ": " + view.serialized()) }; print("PASS " + message) }
        view.insertText("Synthetic today ", replacementRange: NSRange(location: 0, length: 0))
        settle()
        expect(view.serialized().contains("due:"), "canonical serialization")
        expect(view.string.contains("\u{FFFC}"), "inline attachment")
        view.undoManager!.undo()
        settle()
        expect(view.string == "Synthetic today ", "undo restores phrase")
        view.undoManager!.redo()
        settle()
        expect(view.serialized().contains("due:"), "redo restores attachment")
        view.setSelectedRange(NSRange(location: view.string.utf16.count - 1, length: 0))
        view.deleteBackward(nil)
        settle()
        expect(view.serialized() == "Synthetic  ", "atomic backward deletion")
        view.undoManager!.undo()
        settle()
        expect(view.serialized().contains("due:"), "undo deletion restores block source")
        let index = (view.string as NSString).range(of: "\u{FFFC}").location
        view.setSelectedRange(NSRange(location: index, length: 0))
        view.deleteForward(nil)
        settle()
        expect(view.serialized() == "Synthetic  ", "atomic forward deletion")
        expect(bound == view.serialized(), "binding follows edits")
        view.string = ""
        view.undoManager!.removeAllActions()
        view.insertText("🧪 Review !!today ", replacementRange: NSRange(location: 0, length: 0))
        settle()
        expect(view.serialized().contains("due:"), "glued importance/date serialize valid grammar")
        expect((try! TaskGrammar.capture(view.serialized()).task).due != nil, "serialized glued date survives submission")
        expect((try! TaskGrammar.capture(view.serialized()).task).importance == 2, "serialized importance survives submission")
        expect(view.selectedRange().location == view.string.utf16.count, "UTF16 caret preserved after multiple replacements")
        view.string = "Synthetic title\nNotes today !! "
        coordinator.recognize(completedOnly: false)
        expect(!view.string.contains("\u{FFFC}"), "notes remain literal")
        view.string = "Synthetic "
        view.setSelectedRange(NSRange(location: view.string.utf16.count, length: 0))
        view.setMarkedText("today ", selectedRange: NSRange(location: 6, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
        coordinator.recognize(completedOnly: false)
        expect(!view.string.contains("\u{FFFC}"), "IME marked text is not converted")
        expect(!actions.commit(), "submit refuses active IME composition")
        view.unmarkText()

        func reset(_ text: String) {
            view.string = ""
            view.undoManager?.removeAllActions()
            view.typingAttributes = CaptureTextView.attributes
            view.insertText(text, replacementRange: NSRange(location: 0, length: 0))
            settle()
        }
        func blockRange() -> NSRange { (view.string as NSString).range(of: "\u{FFFC}") }
        func task() -> BtdTask { try! TaskGrammar.capture(view.serialized()).task }
        reset("")
        expect(view.serialized().isEmpty && actions.commit(), "empty draft commits safely without attachments")

        // Delete both editable separators without deleting the block. Its own
        // canonical separators must still protect grammar on copy and submission.
        for expression in ["today", "!", "!!", "!!!"] {
            reset("Synthetic " + expression + " ")
            expect(blockRange().location != NSNotFound, "recognized boundary fixture " + expression)
            let due = task().due
            let importance = task().importance
            var r = blockRange()
            view.setSelectedRange(NSRange(location: NSMaxRange(r), length: 0))
            view.deleteForward(nil)
            view.insertText("suffix", replacementRange: view.selectedRange())
            r = blockRange()
            view.setSelectedRange(NSRange(location: r.location, length: 0))
            view.deleteBackward(nil)
            view.insertText("前🧪", replacementRange: view.selectedRange())
            settle()
            expect(task().due == due && task().importance == importance, "both separator deletions and adjacent typing preserve " + expression)
            r = blockRange()
            view.setSelectedRange(r)
            view.copy(nil)
            expect(NSPasteboard.general.string(forType: .string) == view.serialized(in: r), "selection copy is canonical " + expression)
            let copied = view.serialized(in: r)
            expect(copied.hasPrefix(" ") && copied.hasSuffix(" "), "block carries safe separators " + expression)
            view.insertText("replacement", replacementRange: r)
            expect(!view.string.contains("\u{FFFC}"), "selection replacement removes whole block " + expression)
        }

        reset("🧪 é today ")
        view.setSelectedRange(NSRange(location: view.string.utf16.count, length: 0))
        view.insertText("!! ", replacementRange: view.selectedRange())
        settle()
        expect(task().due != nil && task().importance == 2, "canonical-length mapping recognizes after existing Unicode/date block")
        expect(view.selectedRange().location == view.string.utf16.count, "Unicode caret after existing block")
        view.setSelectedRange(NSRange(location: 0, length: view.string.utf16.count))
        view.copy(nil)
        expect(NSPasteboard.general.string(forType: .string) == view.serialized(), "full copy includes text and block canonical source")

        reset("Synthetic tomorrow")
        expect(!view.string.contains("\u{FFFC}"), "uncompleted relative date remains literal")
        expect(actions.commit() && bound.contains("due:"), "button/Command-Return commit freezes relative date before read")
        let frozen = bound
        let future = Date().addingTimeInterval(3 * 86400)
        expect(try! TaskGrammar.capture(frozen).task.due == TaskGrammar.capture(frozen, at: future).task.due, "failed submit source retains date across midnight")
        expect(actions.commit() && bound == frozen, "retry commit does not re-resolve canonical date")

        reset("Synthetic tomorrow -> Parent")
        let arrow = TaskGrammar.arrow(view.serialized()).arrow
        var selectedID: String? = "synthetic-parent-id"
        let oldSource = view.serialized()
        expect(actions.commit(), "arrow draft commits")
        if TaskGrammar.arrow(oldSource).arrow != TaskGrammar.arrow(view.serialized()).arrow { selectedID = nil }
        expect(TaskGrammar.arrow(view.serialized()).arrow == arrow && selectedID != nil, "left canonicalization preserves selected arrow identity")
        print("All synthetic AppKit capture checks passed")
    }
}
