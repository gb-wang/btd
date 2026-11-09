import SwiftUI
import BtdKit

/// An important decision, asked in a Liquid Glass popup over the live window.
struct GlassConfirmation: Identifiable {
    struct Option: Identifiable {
        let id = UUID()
        let title: String
        var role: Role = .normal
        var run: () -> Void
        enum Role { case normal, prominent, destructive }
    }
    let id = UUID()
    let title: String
    let message: String
    let options: [Option]
    var cancel: () -> Void = {}
}

extension AppModel {
    func requestDelete(_ task: BtdTask) {
        confirmation = GlassConfirmation(
            title: "Delete this task?",
            message: "“\(task.title)” moves to Archive › Deleted and is purged after 30 days.",
            options: [.init(title: "Delete", role: .destructive) { [weak self] in self?.delete(task) }])
    }
}

struct GlassConfirmationHost: View {
    @Bindable var model: AppModel
    @Environment(\.accessibilityReduceMotion) private var reduce

    private var active: GlassConfirmation? {
        if let confirmation = model.confirmation { return confirmation }
        guard model.completionCandidate != nil else { return nil }
        return GlassConfirmation(
            title: "Finish this task and its open subtasks?",
            message: "Open subtasks stay in To do if you finish only the parent.",
            options: [.init(title: "Finish parent only") { model.finishParent(children: false) },
                      .init(title: "Finish all", role: .prominent) { model.finishParent(children: true) }],
            cancel: { model.completionCandidate = nil })
    }

    var body: some View {
        ZStack {
            if let confirmation = active {
                Color.black.opacity(0.32).ignoresSafeArea().onTapGesture { close(confirmation) }.transition(.opacity)
                    .accessibilityHidden(true)
                card(confirmation).transition(reduce ? .opacity : .scale(scale: 0.95).combined(with: .opacity))
                    .accessibilityAddTraits(.isModal)
            }
        }.animation(Motion.curve(reduce: reduce), value: active?.title)
    }

    private func card(_ confirmation: GlassConfirmation) -> some View {
        GlassEffectContainer(spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                Text(confirmation.title).font(Typo.sn(15, .semibold)).foregroundStyle(Linear.ink)
                Text(confirmation.message).font(Typo.sn(13)).foregroundStyle(Linear.silver)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button { close(confirmation) } label: {
                        Text("Cancel").font(Typo.sn(13, .medium)).foregroundStyle(Linear.ink).frame(maxWidth: .infinity)
                    }.buttonStyle(.glass).tint(.white.opacity(0.1)).controlSize(.large).keyboardShortcut(.cancelAction)
                    ForEach(confirmation.options) { action($0) }
                }.padding(.top, 12)
            }.padding(20).frame(width: confirmation.options.count > 1 ? 440 : 340, alignment: .leading)
                .modifier(FloatingGlass(radius: 24))
        }
    }

    @ViewBuilder private func action(_ option: GlassConfirmation.Option) -> some View {
        let label = Text(option.title).font(Typo.sn(13, .medium))
            .foregroundStyle(option.role == .normal ? Linear.ink : .white).frame(maxWidth: .infinity)
        let run = { option.run(); model.confirmation = nil }
        switch option.role {
        case .normal:
            Button(action: run) { label }.buttonStyle(.glass).tint(.white.opacity(0.1)).controlSize(.large)
        case .prominent:
            Button(action: run) { label }.buttonStyle(.glassProminent).tint(Linear.indigo).controlSize(.large).keyboardShortcut(.defaultAction)
        case .destructive:
            Button(action: run) { label }.buttonStyle(.glassProminent).tint(Interfere.danger).controlSize(.large).keyboardShortcut(.defaultAction)
        }
    }

    private func close(_ confirmation: GlassConfirmation) {
        confirmation.cancel()
        model.confirmation = nil
    }
}
