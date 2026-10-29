// Shared native task controls. GPLv3; btd's Blinko/bkemo credit is retained.
import SwiftUI
import BtdKit

public enum TaskColors {
    public static let indigo = Color(red: 94/255, green: 106/255, blue: 210/255)
    public static let doing = Color(red: 39/255, green: 166/255, blue: 68/255)
    public static func urgency(_ value: Int, light: Bool = false) -> Color? {
        switch value {
        case 1: color(light ? 0xA37C00 : 0xF2C94C)
        case 2: color(light ? 0xC2570C : 0xF2994A)
        case 3: color(light ? 0xC62828 : 0xEB5757)
        default: nil
        }
    }
    private static func color(_ hex: UInt32) -> Color { Color(red: Double((hex >> 16) & 255)/255, green: Double((hex >> 8) & 255)/255, blue: Double(hex & 255)/255) }
    public static func importance(_ value: Int, light: Bool = false) -> Color {
        switch value {
        case 1: color(light ? 0x5B63C9 : 0x9AA1F5)
        case 2: color(light ? 0x4B3FD6 : 0x7170FF)
        default: color(light ? 0x8A2FC9 : 0xC084FC)
        }
    }
}
public struct TaskStageRing: View {
    public let stage: BtdStage
    public var urgency: Int
    public var size: CGFloat
    public var light: Bool
    public var openInk: Color
    public init(stage: BtdStage, urgency: Int = 0, size: CGFloat = 14, light: Bool = false, openInk: Color = .secondary) {
        self.stage = stage; self.urgency = urgency; self.size = size; self.light = light; self.openInk = openInk
    }
    public var body: some View {
        ZStack {
            switch stage {
            case .backlog: Circle().strokeBorder(openInk, style: StrokeStyle(lineWidth: 1.5, dash: [2, 2]))
            case .todo: Circle().strokeBorder(TaskColors.urgency(urgency, light: light) ?? openInk, lineWidth: 1.5)
            case .doing:
                Circle().strokeBorder(TaskColors.doing, lineWidth: 1.5)
                HalfDisc().fill(TaskColors.doing).padding(size * 0.2)
            case .done:
                Circle().fill(TaskColors.indigo)
                Image(systemName: "checkmark").font(.system(size: size * 0.55, weight: .bold)).foregroundStyle(.white)
            }
        }.frame(width: size, height: size).contentShape(Rectangle())
    }
}
private struct HalfDisc: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let center = CGPoint(x: rect.midX, y: rect.midY)
        path.move(to: center)
        path.addArc(center: center, radius: min(rect.width, rect.height)/2, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
        path.closeSubpath(); return path
    }
}
public struct TaskImportanceBars: View {
    public let level: Int
    public var size: CGFloat
    public var light: Bool
    public init(level: Int, size: CGFloat = 14, light: Bool = false) { self.level = level; self.size = size; self.light = light }
    public var body: some View {
        if level > 0 {
            HStack(alignment: .bottom, spacing: size * 0.125) {
                ForEach(1...3, id: \.self) { bar in
                    RoundedRectangle(cornerRadius: 1).fill(TaskColors.importance(level, light: light).opacity(bar <= level ? 1 : 0.22))
                        .frame(width: size * 0.19, height: size * [0.31, 0.53, 0.75][bar - 1])
                }
            }.frame(width: size, height: size, alignment: .bottom).accessibilityLabel("Importance \(level) of 3")
        }
    }
}

/// Platform-neutral row layout. Hosts provide actions and their native trailing menu.
public struct NativeTaskRow<Trailing: View>: View {
    public let task: BtdTask
    let compact: Bool
    let progress: String?
    let onOpen: () -> Void
    let onAdvance: () -> Void
    let trailing: Trailing
    public init(task: BtdTask, compact: Bool = false, progress: String? = nil,
                onOpen: @escaping () -> Void, onAdvance: @escaping () -> Void, @ViewBuilder trailing: () -> Trailing) {
        self.task = task; self.compact = compact; self.progress = progress
        self.onOpen = onOpen; self.onAdvance = onAdvance; self.trailing = trailing()
    }
    public var body: some View {
        HStack(spacing: 10) {
            Button(action: onAdvance) { TaskStageRing(stage: task.stage, urgency: task.urgency(), size: compact ? 18 : 14).padding(compact ? 10 : 5) }
                .buttonStyle(.plain).frame(minWidth: compact ? 44 : 0, minHeight: compact ? 44 : 0)
                .accessibilityLabel("\(task.stage.title): \(task.title)").accessibilityHint("Move to \(task.stage.next.title)")
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(task.title).strikethrough(task.stage == .done).foregroundStyle(task.stage == .done ? .secondary : .primary)
                        .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                    if compact { metadata }
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(task.title)
                .accessibilityValue([task.due.map { LineTasks.dueLabel($0) }, task.tags.first.map { "#" + $0 }].compactMap { $0 }.joined(separator: ", "))
            if let progress { Text(progress).foregroundStyle(.secondary).font(.caption) }
            TaskImportanceBars(level: task.importance)
            if !compact { metadata }
            trailing
        }.frame(minHeight: compact ? 52 : 40).contentShape(Rectangle())
    }
    private var metadata: some View {
        HStack(spacing: 7) {
            if let due = task.due { Text(LineTasks.dueLabel(due)).foregroundStyle(TaskColors.urgency(task.urgency()) ?? .secondary).lineLimit(1) }
            if task.repeat != nil { Image(systemName: "repeat").foregroundStyle(.secondary).accessibilityLabel("Repeating task") }
            if let tag = task.tags.first { Text("#\(tag)").foregroundStyle(.secondary).lineLimit(1) }
        }.font(.caption)
    }
}
