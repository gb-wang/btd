// The owner's own sites (src/browser.rs, today p.hax429.me) open in a sheet over btd instead of
// leaving the app. It also follows p.hax429.me's sign-in check through btd's rakazo front and back,
// and shows Markdown files as pages. Its web view adds the BtdAgent token to the user agent, so those sites can tell
// they are shown in btd. Done closes it, the Safari button opens the page in Safari, and links to
// other sites open in Safari. Rust calls btd_open_in_app for each link.

import UIKit
import WebKit

@_cdecl("btd_open_in_app")
public func btdOpenInApp(_ url: UnsafePointer<CChar>, _ agent: UnsafePointer<CChar>, _ hosts: UnsafePointer<CChar>, _ script: UnsafePointer<CChar>) {
    guard let url = URL(string: String(cString: url)) else { return }
    let agent = String(cString: agent)
    let hosts = Set(String(cString: hosts).split(separator: ",").map(String.init))
    let script = String(cString: script)
    DispatchQueue.main.async {
        MainActor.assumeIsolated { InAppBrowser.open(url, agent: agent, hosts: hosts, script: script) }
    }
}

@MainActor
final class InAppBrowser: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private static weak var current: InAppBrowser?
    private let web: WKWebView
    private let hosts: Set<String>
    private var titleWatch: NSKeyValueObservation?

    static func open(_ url: URL, agent: String, hosts: Set<String>, script: String) {
        if let current {
            current.web.load(URLRequest(url: url))
            return
        }
        guard let top = topController() else { return }
        let browser = InAppBrowser(url: url, agent: agent, hosts: hosts, script: script)
        let navigation = UINavigationController(rootViewController: browser)
        navigation.modalPresentationStyle = .pageSheet
        top.present(navigation, animated: true)
        current = browser
    }

    private static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    private init(url: URL, agent: String, hosts: Set<String>, script: String) {
        let configuration = WKWebViewConfiguration()
        // Markdown files show as pages (src/markdown.js).
        configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        // WebKit appends this to its own user agent; "Mobile/15E148" is its default here.
        configuration.applicationNameForUserAgent = "Mobile/15E148 \(agent)"
        web = WKWebView(frame: .zero, configuration: configuration)
        self.hosts = hosts
        super.init(nibName: nil, bundle: nil)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.load(URLRequest(url: url))
    }

    required init?(coder: NSCoder) { nil }

    override func loadView() { view = web }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in
            self?.dismiss(animated: true)
        })
        let safari = UIBarButtonItem(image: UIImage(systemName: "safari"), primaryAction: UIAction { [weak self] _ in
            if let url = self?.web.url { UIApplication.shared.open(url) }
        })
        safari.accessibilityLabel = "Open in Safari"
        navigationItem.rightBarButtonItem = safari
        navigationItem.largeTitleDisplayMode = .never
        titleWatch = web.observe(\.title, options: [.initial, .new]) { [weak self] web, _ in
            let title = web.title
            DispatchQueue.main.async { self?.title = title }
        }
    }

    private func inApp(_ url: URL) -> Bool { url.scheme == "https" && hosts.contains(url.host ?? "") }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        // Frames inside the page load as they are; only the page itself leaves for Safari.
        if action.targetFrame?.isMainFrame == false || inApp(url) || ["about", "blob", "data"].contains(url.scheme ?? "") {
            return decisionHandler(.allow)
        }
        decisionHandler(.cancel)
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if inApp(url) { webView.load(URLRequest(url: url)) } else { UIApplication.shared.open(url) }
        }
        return nil
    }
}
