// btd's tab bar on iOS: UIKit's own UITabBar over the web view, so it is drawn in the system's
// Liquid Glass. The page owns what the bar holds (web/src/ui/TabBar.tsx, the owner's tabs from
// tabLayout.ts) and posts it through the "btdTabs" message handler; only btd's own top-level
// page is listened to. A tap sets the page's route, or asks it to open More.
// Rust calls btd_native_tabs_attach once the window's web view exists (src/lib.rs).

import UIKit
import WebKit

@_cdecl("btd_native_tabs_attach")
public func btdNativeTabsAttach(_ webView: UnsafeMutableRawPointer, _ controller: UnsafeMutableRawPointer, _ host: UnsafePointer<CChar>) {
    let web = Unmanaged<WKWebView>.fromOpaque(webView).takeUnretainedValue()
    let vc = Unmanaged<UIViewController>.fromOpaque(controller).takeUnretainedValue()
    let host = String(cString: host)
    DispatchQueue.main.async {
        MainActor.assumeIsolated { NativeTabs.shared.attach(web, in: vc, host: host) }
    }
}

/// The page's symbols in SF Symbols, outline and filled, as iOS tab bars draw them.
private let symbols: [String: (String, String)] = [
    "dashboard": ("square.grid.2x2", "square.grid.2x2.fill"),
    "calendar": ("calendar", "calendar"),
    "items": ("checklist", "checklist"),
    "screentime": ("hourglass", "hourglass"),
    "agents": ("bubble.left.and.bubble.right", "bubble.left.and.bubble.right.fill"),
    "settings": ("gearshape", "gearshape.fill"),
]
private let moreTag = 1_000

/// Reports its height to the page whenever its frame changes (rotation, safe areas).
private final class GlassTabBar: UITabBar {
    var onLayout: (() -> Void)?
    override func layoutSubviews() { super.layoutSubviews(); onLayout?() }
}

@MainActor
final class NativeTabs: NSObject, WKScriptMessageHandler, UITabBarDelegate {
    static let shared = NativeTabs()
    private weak var web: WKWebView?
    private var host = ""
    private let bar = GlassTabBar()
    private var pages: [String] = []
    private var reported: CGFloat = -1

    func attach(_ web: WKWebView, in controller: UIViewController, host: String) {
        guard self.web == nil else { return }
        self.web = web
        self.host = host
        web.configuration.userContentController.add(self, name: "btdTabs")
        let container: UIView = web.superview ?? controller.view
        bar.delegate = self
        bar.isHidden = true
        bar.translatesAutoresizingMaskIntoConstraints = false
        bar.onLayout = { [weak self] in self?.reportHeight() }
        container.addSubview(bar)
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo: container.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: container.trailingAnchor),
            bar.bottomAnchor.constraint(equalTo: container.bottomAnchor),
        ])
        // A page that loaded before the handler existed says what it holds now.
        web.evaluateJavaScript("window.dispatchEvent(new Event('btd:native-tabs'))")
    }

    nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated { receive(message) }
    }

    private func receive(_ message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == host,
              let body = message.body as? [String: Any] else { return }
        guard body["visible"] as? Bool == true, let tabs = body["tabs"] as? [[String: Any]] else {
            bar.isHidden = true
            reported = -1
            setHeight(0)
            return
        }
        let next = tabs.compactMap { $0["page"] as? String }
        if next != pages || bar.items == nil {
            pages = next
            var items: [UITabBarItem] = tabs.enumerated().map { index, tab in
                let page = tab["page"] as? String ?? ""
                let (outline, filled) = symbols[page] ?? ("circle", "circle.fill")
                let item = UITabBarItem(title: nil, image: UIImage(systemName: outline), selectedImage: UIImage(systemName: filled))
                item.tag = index
                item.accessibilityLabel = tab["label"] as? String
                return item
            }
            let more = UITabBarItem(title: nil, image: UIImage(systemName: "ellipsis"), selectedImage: UIImage(systemName: "ellipsis"))
            more.tag = moreTag
            more.accessibilityLabel = "More"
            items.append(more)
            bar.setItems(items, animated: false)
        }
        let selected = body["selected"] as? String
        bar.selectedItem = bar.items?.first { $0.tag == (selected == "more" ? moreTag : pages.firstIndex(of: selected ?? "") ?? -1) }
        // A running timer puts a dot on More, green or amber when paused, as on the web.
        let more = bar.items?.last
        switch body["timer"] as? String {
        case "running": more?.badgeValue = ""; more?.badgeColor = .systemGreen
        case "paused": more?.badgeValue = ""; more?.badgeColor = .systemOrange
        default: more?.badgeValue = nil
        }
        bar.isHidden = false
        reportHeight()
    }

    func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        if item.tag == moreTag {
            web?.evaluateJavaScript("window.dispatchEvent(new Event('btd:more'))")
        } else if pages.indices.contains(item.tag) {
            let page = pages[item.tag]
            // Pages come from the known list only, so nothing from the page runs as script.
            guard symbols[page] != nil else { return }
            web?.evaluateJavaScript("location.hash = '#\(page)'")
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    /// How much of the page's bottom the bar covers, for the page to keep its content clear.
    private func reportHeight() {
        guard !bar.isHidden, let container = bar.superview else { return }
        let height = max(0, container.bounds.height - bar.frame.minY)
        guard abs(height - reported) > 0.5 else { return }
        reported = height
        setHeight(height)
    }

    private func setHeight(_ height: CGFloat) {
        web?.evaluateJavaScript("document.documentElement.style.setProperty('--btd-native-tabbar', '\(Int(height.rounded()))px')")
    }
}
