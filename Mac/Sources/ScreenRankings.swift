import SwiftUI
import AppKit
import BtdKit

struct ScreenRankings: View {
    let summary: ScreenSummary?
    @State private var list = "Apps"
    @State private var selected: ScreenTotal?
    private var items: [ScreenTotal] {
        switch list { case "Windows": summary?.windows ?? []; case "Sites": summary?.domains ?? []; default: summary?.apps ?? [] }
    }
    var body: some View {
        FloatingPanel(title: list, count: items.count, trailing: {
            GlassSwitchBar(title: "List", selection: $list, labels: ["Apps", "Windows", "Sites"])
        }) {
            if items.isEmpty {
                Text(list == "Sites" ? "No websites recorded. Website recording needs to be enabled in Settings." : "No recorded activity in this period.")
                    .foregroundStyle(Linear.silver).padding(16).frame(maxWidth: .infinity, alignment: .leading)
            }
            LazyVStack(spacing: 4) {
                ForEach(items) { item in
                    Button { selected = item } label: {
                        HStack(spacing: 9) {
                            ScreenAppIcon(bundleID: item.bundleId)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.label).lineLimit(list == "Windows" ? 2 : 1).foregroundStyle(Linear.ink)
                                Text(ScreenPalette.label(item.category)).font(Typo.sn(11)).foregroundStyle(Linear.silver)
                            }
                            Spacer(minLength: 12)
                            VStack(alignment: .trailing, spacing: 3) {
                                Text(ScreenPalette.duration(item.seconds)).monospacedDigit()
                                Text("\(Int(item.seconds / max(1, summary?.total ?? 0) * 100))%").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                            }
                        }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .background(alignment: .leading) {
                                GeometryReader { geometry in
                                    RoundedRectangle(cornerRadius: 7).fill(ScreenPalette.color(item.category).opacity(0.18))
                                        .frame(width: geometry.size.width * min(1, item.seconds / max(1, items.first?.seconds ?? 1)))
                                }
                            }
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain).help("\(item.label) · \(ScreenPalette.duration(item.seconds)) · \(ScreenPalette.label(item.category))")
                }
            }.padding(10)
        }
        .popover(item: $selected) { item in
            VStack(alignment: .leading, spacing: 10) {
                HStack { ScreenAppIcon(bundleID: item.bundleId); Text(item.label).font(Typo.sn(13, .semibold)).textSelection(.enabled) }
                Text("\(ScreenPalette.duration(item.seconds)) · \(ScreenPalette.label(item.category))")
                if list == "Apps" {
                    let windows = (summary?.windows ?? []).filter { $0.bundleId == item.bundleId }
                    Text("Recorded windows").foregroundStyle(Linear.silver)
                    if windows.isEmpty { Text("No window titles available.").foregroundStyle(Linear.silver) }
                    ForEach(Array(windows.prefix(12))) { window in
                        HStack(alignment: .top) { Text(window.label).textSelection(.enabled); Spacer(); Text(ScreenPalette.duration(window.seconds)) }
                    }
                }
            }.padding(16).frame(width: 380)
        }
    }
}

private struct ScreenAppIcon: View {
    let bundleID: String
    @State private var image: NSImage?
    private func loadImage() -> NSImage? {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { return nil }
        return NSWorkspace.shared.icon(forFile: url.path)
    }
    var body: some View {
        Group {
            if let image { Image(nsImage: image).resizable().frame(width: 22, height: 22) }
            else { Image(systemName: "app.fill").foregroundStyle(Linear.silver).frame(width: 22, height: 22) }
        }.task(id: bundleID) { image = loadImage() }
    }
}
