// The owner's own sites (src/browser.rs, today p.hax429.me) open in a sheet over btd instead of
// leaving the app. It also follows p.hax429.me's sign-in check through btd's rakazo front and back,
// shows Markdown files as pages, scales pages wider than the phone to fit (src/fit.js) and brings each
// page into focus from a blur as it loads (src/reveal.js). A bar under
// the title shows loading; a page that fails to load says so with Try Again, and a page whose web
// process quits (a heavy page can run out of memory) loads again. Its web view adds the BtdAgent token to the user agent, so those sites can tell
// they are shown in btd. Done closes it, the Safari button opens the page in Safari, and links to
// other sites open in Safari. Rust calls btd_open_in_app for each link.

import UIKit
import WebKit

@_cdecl("btd_open_in_app")
public func btdOpenInApp(_ url: UnsafePointer<CChar>, _ agent: UnsafePointer<CChar>, _ hosts: UnsafePointer<CChar>, _ script: UnsafePointer<CChar>, _ early: UnsafePointer<CChar>) {
    guard let url = URL(string: String(cString: url)) else { return }
    let agent = String(cString: agent)
    let hosts = Set(String(cString: hosts).split(separator: ",").map(String.init))
    let script = String(cString: script)
    let early = String(cString: early)
    DispatchQueue.main.async {
        MainActor.assumeIsolated { InAppBrowser.open(url, agent: agent, hosts: hosts, script: script, early: early) }
    }
}

@MainActor
final class InAppBrowser: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private static weak var current: InAppBrowser?
    private let web: WKWebView
    private let hosts: Set<String>
    private var titleWatch: NSKeyValueObservation?
    private var progressWatch: NSKeyValueObservation?
    private let progress = UIProgressView(progressViewStyle: .bar)

    static func open(_ url: URL, agent: String, hosts: Set<String>, script: String, early: String) {
        // A sheet swiped away can outlive its dismissal for a moment; never load into one off screen.
        if let current, current.navigationController?.presentingViewController != nil, !(current.navigationController?.isBeingDismissed ?? true) {
            current.web.load(URLRequest(url: url))
            return
        }
        guard let top = topController() else { return }
        let browser = InAppBrowser(url: url, agent: agent, hosts: hosts, script: script, early: early)
        let navigation = UINavigationController(rootViewController: browser)
        navigation.modalPresentationStyle = .pageSheet
        navigation.sheetPresentationController?.prefersGrabberVisible = true
        top.present(navigation, animated: true)
        current = browser
    }

    private static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var top = scenes.flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
        while let presented = top?.presentedViewController { top = presented }
        return top
    }

    private init(url: URL, agent: String, hosts: Set<String>, script: String, early: String) {
        let configuration = WKWebViewConfiguration()
        // The page starts blurred and clears as it loads (src/reveal.js); this runs before its own scripts.
        configuration.userContentController.addUserScript(WKUserScript(source: early, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // Markdown files show as pages and wide pages fit (src/markdown.js, src/fit.js).
        configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        // WebKit appends this to its own user agent; "Mobile/15E148" is its default here.
        configuration.applicationNameForUserAgent = "Mobile/15E148 \(agent)"
        web = WKWebView(frame: .zero, configuration: configuration)
        self.hosts = hosts
        super.init(nibName: nil, bundle: nil)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        // btd is dark: no white flash before the page draws.
        web.isOpaque = false
        web.backgroundColor = .systemBackground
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
        progress.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(progress)
        NSLayoutConstraint.activate([
            progress.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            progress.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progress.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        progressWatch = web.observe(\.estimatedProgress, options: [.initial, .new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                let value = Float(self.web.estimatedProgress), loading = self.web.isLoading
                self.progress.setProgress(value, animated: value > self.progress.progress)
                UIView.animate(withDuration: 0.2) { self.progress.alpha = loading && value < 1 ? 1 : 0 }
            }
        }
        titleWatch = web.observe(\.title, options: [.initial, .new]) { [weak self] web, _ in
            let title = web.title
            DispatchQueue.main.async { self?.title = title }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        contentUnavailableConfiguration = nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    /// The page's web process quit, usually out of memory on a heavy page: load it again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    /// Says why the page did not load, with Try Again. A navigation btd cancelled itself (a link
    /// sent to Safari, or one load replacing another) is not a failure.
    private func failed(_ error: Error) {
        let error = error as NSError
        if error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain" && error.code == 102 { return }
        let failing = (error.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? web.url
        var page = UIContentUnavailableConfiguration.empty()
        page.image = UIImage(systemName: "wifi.exclamationmark")
        page.text = "The page didn't load"
        page.secondaryText = error.localizedDescription
        var button = UIButton.Configuration.filled()
        button.title = "Try Again"
        button.cornerStyle = .capsule
        page.button = button
        page.buttonProperties.primaryAction = UIAction { [weak self] _ in
            guard let self else { return }
            self.contentUnavailableConfiguration = nil
            if let failing { self.web.load(URLRequest(url: failing)) } else { self.web.reload() }
        }
        contentUnavailableConfiguration = page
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
