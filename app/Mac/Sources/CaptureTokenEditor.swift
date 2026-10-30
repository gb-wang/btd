import AppKit
import SwiftUI
import BtdKit

/// The binding is always grammar, never U+FFFC or a second metadata draft.
/// TextKit owns selection, attachment deletion, marked text and the undo stack.
@MainActor final class CaptureEditorActions {
    weak var coordinator: CaptureTokenEditor.Coordinator?

    /// All submit paths (button, Command-Return and Return) freeze relative dates
    /// before the owner reads the binding. Never submit an in-progress IME edit.
    func commit() -> Bool { coordinator?.commit() ?? false }
}

struct CaptureTokenEditor: NSViewRepresentable {
    @Binding var text: String
    var focusRequest: Int
    var onSubmit: () -> Void
    var actions: CaptureEditorActions? = nil

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        let view = CaptureTextView(frame: .zero)
        view.drawsBackground = false
        view.isRichText = true
        view.importsGraphics = false
        view.allowsUndo = true
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false
        view.font = CaptureTextView.captureFont
        view.textColor = NSColor(Linear.ink)
        view.insertionPointColor = NSColor(Linear.ink)
        view.textContainerInset = NSSize(width: 0, height: 3)
        view.textContainer?.lineFragmentPadding = 0
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.textContainer?.widthTracksTextView = true
        view.setAccessibilityIdentifier("captureField")
        view.setAccessibilityLabel("Add a task to Backlog")
        view.delegate = context.coordinator
        view.onBlur = { [weak coordinator = context.coordinator] in coordinator?.recognize(completedOnly: false) }
        scroll.documentView = view
        context.coordinator.view = view
        actions?.coordinator = context.coordinator
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        actions?.coordinator = coordinator
        guard let view = coordinator.view else { return }
        if !view.hasMarkedText(), view.serialized() != text {
            // External changes are submission/reset, not keystrokes. Do not leave
            // an undo operation capable of resurrecting a successfully saved task.
            view.string = text
            view.typingAttributes = CaptureTextView.attributes
            view.undoManager?.removeAllActions()
            view.needsDisplay = true
        }
        if focusRequest != coordinator.lastFocusRequest {
            coordinator.lastFocusRequest = focusRequest
            if focusRequest > 0 {
                DispatchQueue.main.async { [weak view] in
                    guard let view else { return }
                    view.window?.makeFirstResponder(view)
                }
            }
        }
    }

    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: CaptureTokenEditor
        weak var view: CaptureTextView?
        var lastFocusRequest = 0
        private var recognizing = false
        private var fadeTask: Task<Void, Never>?

        init(_ parent: CaptureTokenEditor) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard let view, !recognizing else { return }
            view.needsDisplay = true
            guard !view.hasMarkedText() else { return }
            if view.undoManager?.isUndoing != true, view.undoManager?.isRedoing != true {
                recognize(completedOnly: true)
            }
            parent.text = view.serialized()
            // Attachments must never leak their attributes into the next word.
            view.typingAttributes = CaptureTextView.attributes
        }

        func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
            guard !textView.hasMarkedText() else { return false }
            if commandSelector == #selector(NSTextView.insertNewline(_:)) {
                if commit() { parent.onSubmit() }
                return true
            }
            // Option-Return remains a native newline for notes/multiline drafts.
            return false
        }

        func commit() -> Bool {
            guard let view, !view.hasMarkedText() else { return false }
            recognize(completedOnly: false)
            parent.text = view.serialized()
            return true
        }

        func recognize(completedOnly: Bool) {
            guard let view, !view.hasMarkedText(), !recognizing,
                  view.undoManager?.isUndoing != true, view.undoManager?.isRedoing != true else { return }
            let source = view.serialized() as NSString
            let tokens = TaskGrammar.tokens(in: source as String)
            guard !tokens.isEmpty else { return }
            // Map canonical UTF-16 offsets back into TextKit's one-character blocks.
            var blocks: [(display: NSRange, source: NSRange)] = []
            var extra = 0
            view.textStorage?.enumerateAttribute(.attachment, in: NSRange(location: 0, length: view.string.utf16.count)) { value, range, _ in
                guard let attachment = value as? CaptureBlockAttachment else { return }
                let canonical = NSRange(location: range.location + extra, length: attachment.source.utf16.count)
                blocks.append((range, canonical))
                extra += canonical.length - range.length
            }
            var replacements: [(NSRange, CaptureToken)] = []
            for token in tokens {
                let range = token.range
                guard range.location >= 0, range.length > 0, NSMaxRange(range) <= source.length,
                      !blocks.contains(where: { NSIntersectionRange($0.source, range).length > 0 }) else { continue }
                if completedOnly {
                    guard NSMaxRange(range) < source.length,
                          let scalar = UnicodeScalar(source.character(at: NSMaxRange(range))),
                          CharacterSet.whitespacesAndNewlines.contains(scalar) else { continue }
                }
                let offset = blocks.filter { NSMaxRange($0.source) <= range.location }
                    .reduce(0) { $0 + $1.source.length - $1.display.length }
                replacements.append((NSRange(location: range.location - offset, length: range.length), token))
            }
            guard !replacements.isEmpty else { return }
            recognizing = true
            view.breakUndoCoalescing()
            // breakUndoCoalescing separates typing runs, but NSUndoManager still
            // groups all edits in this event. Close only its single event group
            // so Undo first restores the phrase rather than erasing the typing.
            if let undo = view.undoManager, undo.groupingLevel == 1 {
                undo.endUndoGrouping()
                undo.beginUndoGrouping()
            }
            view.undoManager?.beginUndoGrouping()
            var selection = view.selectedRange()
            let fade = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
            for (range, token) in replacements.reversed() {
                let block = CaptureBlockAttachment(source: token.source, label: token.label, kind: token.kind, fade: fade)
                let attributed = NSMutableAttributedString(attachment: block)
                attributed.addAttributes(CaptureTextView.attributes, range: NSRange(location: 0, length: 1))
                view.insertText(attributed, replacementRange: range)
                // Keep the caret/selection in the user's text, even when multiple
                // earlier phrases collapse into a single TextKit character.
                func mapped(_ position: Int) -> Int {
                    if position <= range.location { return position }
                    if position >= NSMaxRange(range) { return position - range.length + 1 }
                    return range.location + 1
                }
                let end = mapped(NSMaxRange(selection))
                selection.location = mapped(selection.location)
                selection.length = max(0, end - selection.location)
            }
            view.setSelectedRange(selection)
            view.typingAttributes = CaptureTextView.attributes
            view.undoManager?.endUndoGrouping()
            view.breakUndoCoalescing()
            recognizing = false
            parent.text = view.serialized()
            if fade {
                fadeTask?.cancel()
                fadeTask = Task { @MainActor [weak view] in
                    for _ in 0..<13 {
                        guard !Task.isCancelled else { return }
                        view?.needsDisplay = true
                        try? await Task.sleep(for: .milliseconds(16))
                    }
                }
            }
        }
    }
}

final class CaptureTextView: NSTextView {
    static var captureFont: NSFont { NSFont(name: "SNPro-Regular", size: 13) ?? .systemFont(ofSize: 13) }
    static var attributes: [NSAttributedString.Key: Any] { [.font: captureFont, .foregroundColor: NSColor(Linear.ink)] }
    var onBlur: (() -> Void)?

    func serialized(in range: NSRange? = nil) -> String {
        guard let textStorage else { return string }
        let range = range ?? NSRange(location: 0, length: textStorage.length)
        var result = ""
        textStorage.enumerateAttributes(in: range) { attributes, run, _ in
            if let block = attributes[.attachment] as? CaptureBlockAttachment { result += block.source }
            else { result += (textStorage.string as NSString).substring(with: run) }
        }
        return result
    }

    override func resignFirstResponder() -> Bool {
        let result = super.resignFirstResponder()
        if result { onBlur?() }
        return result
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        if string.isEmpty {
            ("Add a task to Backlog" as NSString).draw(at: NSPoint(x: 0, y: textContainerInset.height), withAttributes: [
                .font: Self.captureFont, .foregroundColor: NSColor(Linear.quiet)
            ])
        }
    }

    override func copy(_ sender: Any?) {
        guard selectedRange().length > 0 else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(serialized(in: selectedRange()), forType: .string)
    }

    override func cut(_ sender: Any?) {
        guard selectedRange().length > 0 else { return }
        copy(sender)
        insertText("", replacementRange: selectedRange())
    }

    override func paste(_ sender: Any?) {
        guard let plain = NSPasteboard.general.string(forType: .string) else { return }
        insertText(plain, replacementRange: selectedRange())
    }
}

/// The attachment itself carries the canonical grammar through native undo/redo.
nonisolated final class CaptureBlockAttachment: NSTextAttachment {
    let source: String

    @MainActor init(source: String, label: String, kind: String, fade: Bool) {
        // Separators belong to the atomic semantic unit, not its editable
        // neighbours. Typing or deleting spaces on either side cannot glue
        // due:… or a low-importance ! to ordinary title text. Offset mapping
        // above deliberately counts this full canonical UTF-16 length.
        self.source = " " + source.trimmingCharacters(in: .whitespacesAndNewlines) + " "
        super.init(data: nil, ofType: nil)
        let font = NSFont(name: "SNPro-Medium", size: 11.5) ?? .systemFont(ofSize: 11.5, weight: .medium)
        var dated = BtdTask(title: "Capture")
        dated.due = kind == "due" && source != "due:none" ? String(source.dropFirst(4)) : nil
        let color = NSColor(kind == "due" ? (Priority.urgency(dated.urgency()) ?? Linear.silver) : Priority.importance(source.filter { $0 == "!" }.count))
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        let title = label as NSString
        let size = NSSize(width: ceil(title.size(withAttributes: attributes).width) + 14, height: 20)
        let image = NSImage(size: size, flipped: false) { rect in
            color.withAlphaComponent(0.09).setFill()
            NSBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), xRadius: 5, yRadius: 5).fill()
            color.withAlphaComponent(0.15).setStroke()
            NSBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), xRadius: 5, yRadius: 5).stroke()
            title.draw(at: NSPoint(x: 7, y: 3), withAttributes: attributes)
            return true
        }
        image.accessibilityDescription = label
        attachmentCell = CaptureBlockCell(image: image, fade: fade)
    }

    required init?(coder: NSCoder) { nil }
}

final class CaptureBlockCell: NSTextAttachmentCell {
    private let started: TimeInterval
    init(image: NSImage, fade: Bool) {
        started = fade ? ProcessInfo.processInfo.systemUptime : 0
        super.init(imageCell: image)
    }
    required init(coder: NSCoder) { fatalError("Capture blocks are ephemeral") }
    nonisolated override func cellBaselineOffset() -> NSPoint { NSPoint(x: 0, y: -4) }
    override func draw(withFrame cellFrame: NSRect, in controlView: NSView?) {
        NSGraphicsContext.saveGraphicsState()
        let progress = min(1, (ProcessInfo.processInfo.systemUptime - started) / 0.2)
        NSGraphicsContext.current?.cgContext.setAlpha(0.65 + 0.35 * progress)
        super.draw(withFrame: cellFrame, in: controlView)
        NSGraphicsContext.restoreGraphicsState()
    }
}
