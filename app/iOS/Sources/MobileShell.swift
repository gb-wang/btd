import SwiftUI
import BtdKit
import BtdUI

struct MobileShell: View {
    @Bindable var client: TaskClient
    @State private var selected: BtdTask?
    @State private var capture = false
    @State private var settings = false
    @State private var tab = "dashboard"
    var body: some View {
        Group {
            if client.connected {
                TabView(selection: $tab) {
                    Tab("Dashboard", systemImage: "square.grid.2x2", value: "dashboard") { navigation("Dashboard") { MobileDashboard(client: client, open: open, openScreenTime: { tab = "screen" }) } }
                    Tab("Tasks", systemImage: "checklist", value: "tasks") { navigation("Tasks") { MobileTasks(client: client, open: open) } }
                    Tab("Calendar", systemImage: "calendar", value: "calendar") { navigation("Calendar") { MobileCalendar(client: client, open: open) } }
                    Tab("Screen time", systemImage: "chart.bar.xaxis", value: "screen") { navigation("Screen time") { MobileScreenTime(client: client).id(client.session?.key ?? "demo") } }
                    Tab("Analytics", systemImage: "chart.xyaxis.line", value: "analytics") { navigation("Analytics") { MobileAnalytics(client: client) } }
                }.id(client.session?.key ?? "demo")
            } else {
                NavigationStack {
                    MobileSettings(client: client)
                        .navigationTitle("Welcome to btd")
                }
            }
        }
        .sheet(isPresented: $capture) { MobileCapture(client: client) }
        .sheet(isPresented: $settings) { NavigationStack { MobileSettings(client: client).navigationTitle("Settings").toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { settings = false } } } } }
        .sheet(item: $selected) { task in MobileTaskEditor(client: client, task: task) }
        .alert("btd", isPresented: Binding(get: { client.error != nil }, set: { if !$0 { client.error = nil } })) {
            Button("OK") { client.error = nil }
        } message: { Text(client.error ?? "") }
        .confirmationDialog("Finish this task and its open subtasks?", isPresented: Binding(get: { client.completionCandidate != nil }, set: { if !$0 { client.completionCandidate = nil } }), titleVisibility: .visible) {
            Button("Finish all") { client.finishParent(children: true) }
            Button("Finish parent only") { client.finishParent(children: false) }
            Button("Cancel", role: .cancel) { client.completionCandidate = nil }
        }
    }
    private func open(_ task: BtdTask) { client.open(task); selected = client.tasks.first { $0.id == task.id } ?? task }
    private func navigation<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            content().navigationTitle(title)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { settings = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel("Settings")
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { capture = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add task")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    HStack(spacing: 6) {
                        Circle().fill(client.pendingCount > 0 ? Color.orange : Color.secondary).frame(width: 5, height: 5)
                        Text(client.syncLabel)
                        if client.pendingCount > 0 { Text("· \(client.pendingCount) queued") }
                        Spacer()
                        Button("Sync") { Task { await client.syncNow() } }.disabled(client.demo || client.sync == nil)
                    }.font(.caption2).foregroundStyle(.secondary).padding(.horizontal).padding(.vertical, 6).background(.bar)
                }
        }
    }
}

struct MobileTaskRow: View {
    @Bindable var client: TaskClient
    let task: BtdTask
    let open: (BtdTask) -> Void
    var body: some View {
        NativeTaskRow(task: task, compact: true, onOpen: { open(task) }, onAdvance: { client.move(task, to: task.stage.next) }) {
            Menu {
                ForEach(BtdStage.allCases) { stage in Button("Move to \(stage.title)") { client.move(task, to: stage) } }
                Button("Edit") { open(task) }
                if task.deletedAt != nil { Button("Restore") { client.restore(task) } }
                else { Button("Delete", role: .destructive) { client.delete(task) } }
            } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }.accessibilityLabel("Actions for \(task.title)")
        }
        .swipeActions(edge: .trailing) {
            if task.deletedAt == nil { Button("Delete", role: .destructive) { client.delete(task) } }
            else { Button("Restore") { client.restore(task) }.tint(.green) }
        }
    }
}
