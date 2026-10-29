import SwiftUI
import BtdKit

struct CalendarPage: View {
    @Bindable var model: AppModel
    var sourceTasks: [BtdTask]? = nil
    private var tasks: [BtdTask] { sourceTasks ?? model.filtered }
    @State private var month = Date.now
    @State private var selected = Date.now
    @State private var draft = ""
    private var calendar: Calendar { var value = Calendar.current; value.firstWeekday = 2; return value }
    private var dates: [Date] {
        guard let interval = calendar.dateInterval(of: .month, for: month) else { return [] }
        let offset = (calendar.component(.weekday, from: interval.start) + 5) % 7
        return (0..<42).compactMap { calendar.date(byAdding: .day, value: $0 - offset, to: interval.start) }
    }
    private var selectedTasks: [BtdTask] { tasks.filter { $0.isActive && $0.due == LineTasks.dateKey(selected) } }
    var body: some View {
        HStack(alignment: .top, spacing: 18) {
            FloatingPanel(title: month.formatted(.dateTime.month(.wide).year()), trailing: {
                HStack {
                    Button { shift(-1) } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Previous month")
                    Button("Today") { month = .now; selected = .now }
                    Button { shift(1) } label: { Image(systemName: "chevron.right") }.accessibilityLabel("Next month")
                }.buttonStyle(.glass)
            }) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 7), spacing: 6) {
                    ForEach(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], id: \.self) { Text($0).foregroundStyle(Linear.silver).font(Typo.sn(11)).padding(.vertical, 8) }
                    ForEach(dates, id: \.self) { date in
                        let key = LineTasks.dateKey(date)
                        let tasks = tasks.filter { $0.isActive && $0.due == key }
                        let same = calendar.isDate(date, equalTo: month, toGranularity: .month)
                        Button { selected = date } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(calendar.component(.day, from: date))").foregroundStyle(same ? Linear.ink : Linear.quiet)
                                HStack(spacing: 3) {
                                    ForEach(Array(tasks.prefix(4))) { task in Circle().fill(task.stage == .done ? Linear.indigo : Priority.urgency(task.urgency()) ?? Linear.silver).frame(width: 4, height: 4) }
                                }.frame(height: 6)
                                Spacer(minLength: 0)
                            }.padding(8).frame(maxWidth: .infinity, minHeight: 68, alignment: .topLeading)
                                .background(.white.opacity(calendar.isDate(date, inSameDayAs: selected) ? 0.08 : 0.02), in: RoundedRectangle(cornerRadius: 10))
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(calendar.isDate(date, inSameDayAs: selected) ? Linear.violetText : .clear))
                        }.buttonStyle(.plain).accessibilityLabel("\(date.formatted(date: .complete, time: .omitted)), \(tasks.count) tasks")
                    }
                }.padding(12)
            }
            FloatingPanel(title: selected.formatted(.dateTime.month(.abbreviated).day()), count: selectedTasks.count) {
                VStack(spacing: 12) {
                    if selectedTasks.isEmpty { Text("No tasks due").foregroundStyle(Linear.silver).padding(24) }
                    ForEach(selectedTasks) { TaskRow(model: model, task: $0) }
                    HStack {
                        TextField("Add a task for this day", text: $draft).onSubmit(addTask)
                        Button(action: addTask) { Image(systemName: "plus") }.disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityLabel("Add task for selected day")
                    }.padding(12)
                }
            }.frame(width: 320)
        }
    }
    private func shift(_ value: Int) { month = calendar.date(byAdding: .month, value: value, to: month) ?? month }
    private func addTask() { if model.capture("\(draft) due:\(LineTasks.dateKey(selected))") { draft = "" } }
}
