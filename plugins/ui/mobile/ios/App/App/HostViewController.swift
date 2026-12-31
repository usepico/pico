import Capacitor
import UIKit
import WebKit

// One host's web view: its own Capacitor bridge, its own data store, its own pages, and a Shell plugin that is bound to
// this host and answers for no other.
final class HostViewController: CAPBridgeViewController {
    nonisolated(unsafe) static var alive = 0

    let hostId: String
    let isHome: Bool
    // The token of the pairing this view started with: a page that says it was unpaired answers for that pairing only.
    let token: String?
    let pages: PageStore
    private(set) var pageView: PageView!
    private(set) weak var shell: ShellPlugin?
    private unowned let screen: HostScreen
    private var waiting: [() -> Void] = []
    private var settlingUntil = Date.distantPast

    init(screen: HostScreen, hostId: String, isHome: Bool, token: String?) {
        self.screen = screen
        self.hostId = hostId
        self.isHome = isHome
        self.token = token
        pages = PageStore(root: HostPaths.dir(hostId).appending(path: "pages"))
        super.init(nibName: nil, bundle: nil)
        pageView = PageView(store: pages)
        Self.alive += 1
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    deinit { Self.alive -= 1 }

    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        GuardedConfiguration(
            like: super.webViewConfiguration(for: instanceConfiguration), dataStore: HostPaths.dataStore(hostId))
    }

    override func capacitorDidLoad() {
        let shell = ShellPlugin(host: self, screen: screen)
        self.shell = shell
        bridge?.registerPluginInstance(shell)
        bridge?.registerPluginInstance(NoWebViewPlugin())
        pageView.controller = self
        let id = pages.shownAtStart()
        pages.setShowing(id)
        if let id { bridge?.setServerBasePath(pages.path(of: id)) }
    }

    // The base path that Capacitor persists for every bridge to read is never read.
    override func updateAppLocationIfNeeded() {}

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let view = ShellWebView(frame: frame, configuration: configuration)
        view.pageView = pageView
        return view
    }

    func setFront(_ front: Bool) {
        pages.front(front)
        pageView.watchTrial()
    }

    var isSettling: Bool { Date() < settlingUntil }

    // Asks the page to write what it keeps, and runs done when it has, or after two seconds.
    func ask(then done: @escaping () -> Void = {}) {
        guard let shell else { return done() }
        settlingUntil = Date().addingTimeInterval(Self.limit)
        waiting.append(done)
        shell.notifyListeners("leaving", data: [:])
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.limit) { [weak self] in self?.answered() }
    }

    private static let limit = 2.0

    func answered() {
        let done = waiting
        waiting = []
        settlingUntil = .distantPast
        done.forEach { $0() }
    }

    // Takes the web view apart, so that nothing of it stays: not its page, its timers or its process.
    func close() {
        pageView.stop()
        answered()
        webView?.stopLoading()
        webView?.configuration.userContentController.removeAllScriptMessageHandlers()
        willMove(toParent: nil)
        view.removeFromSuperview()
        removeFromParent()
    }
}

// What the web view shows: the page PageStore names, or the one the app came with. A page that is on trial is
// refused when it has not said that it started within ten seconds in which its host was in front: iOS stops a web
// view in the background, and a page that goes in there would be refused for nothing.
final class PageView {
    private static let limit = 10.0
    private static let tick = 0.25
    let store: PageStore
    weak var controller: CAPBridgeViewController?
    private var trial: Timer?

    init(store: PageStore) { self.store = store }

    private var installed: String {
        Bundle.main.url(forResource: "public", withExtension: nil)!.path
    }

    // Loads the page that should show now. Every page serves its files under the same names, and the web view
    // would give the module of the page before from its memory cache, so its caches go first.
    func show() {
        DispatchQueue.main.async { [self] in
            guard let controller, let webView = controller.webView else { return }
            let caches: Set<String> = [WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeDiskCache]
            webView.configuration.websiteDataStore.removeData(ofTypes: caches, modifiedSince: .distantPast) { [self] in
                store.setShowing(store.pageToShow())
                self.controller?.setServerBasePath(path: store.pageToShow().map(store.path(of:)) ?? installed)
                watchTrial()
            }
        }
    }

    // Counts the time a page on trial has been in front, and refuses it at the limit.
    func watchTrial() {
        DispatchQueue.main.async { [self] in
            trial?.invalidate()
            trial = nil
            guard store.isTrying() else { return }
            trial = Timer.scheduledTimer(withTimeInterval: Self.tick, repeats: true) { [weak self] _ in
                guard let self, UIApplication.shared.applicationState == .active else { return }
                if store.wait(Self.tick, limit: Self.limit) { show() }
            }
        }
    }

    // The web view's process ended, and the web view is about to load the same page again.
    func processEnded() -> Bool {
        guard store.shownStopped("the web view ended while it started") else { return false }
        show()
        return true
    }

    func stop() {
        trial?.invalidate()
        trial = nil
    }
}

// Without the bar of arrows and Done over the keyboard, which would cover the message field while a
// hardware keyboard is in use.
final class ShellWebView: WKWebView {
    weak var pageView: PageView?
    override var inputAccessoryView: UIView? { nil }

    // Capacitor reloads the page when the web view's process ends, and nothing tells the app that it did. A page
    // on trial that ended it is refused, and the page before it loads in place of that reload.
    override func reload() -> WKNavigation? {
        (pageView?.processEnded() ?? false) ? nil : super.reload()
    }
}

// Passes a request to Capacitor's asset handler only when it is for a file of the page, which PageStore.isPageFile says.
final class PageFiles: NSObject, WKURLSchemeHandler {
    private let inner: WKURLSchemeHandler

    init(_ inner: WKURLSchemeHandler) { self.inner = inner }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, PageStore.isPageFile(path: url.path) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        inner.webView(webView, start: task)
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        inner.webView(webView, stop: task)
    }
}

// Capacitor gives its asset handler to the configuration itself, after the configuration was made, so the guard goes in
// where the handler is set.
final class GuardedConfiguration: WKWebViewConfiguration {
    // Capacitor's configuration, with a data store of its own: no two web views of the app share one.
    convenience init(like base: WKWebViewConfiguration, dataStore: UUID) {
        self.init()
        websiteDataStore = WKWebsiteDataStore(forIdentifier: dataStore)
        allowsInlineMediaPlayback = base.allowsInlineMediaPlayback
        suppressesIncrementalRendering = base.suppressesIncrementalRendering
        allowsAirPlayForMediaPlayback = base.allowsAirPlayForMediaPlayback
        mediaTypesRequiringUserActionForPlayback = base.mediaTypesRequiringUserActionForPlayback
        limitsNavigationsToAppBoundDomains = base.limitsNavigationsToAppBoundDomains
        preferences.isElementFullscreenEnabled = true
        applicationNameForUserAgent = base.applicationNameForUserAgent
        defaultWebpagePreferences.preferredContentMode = base.defaultWebpagePreferences.preferredContentMode
    }

    override func setURLSchemeHandler(_ handler: WKURLSchemeHandler?, forURLScheme scheme: String) {
        super.setURLSchemeHandler(handler.map(PageFiles.init), forURLScheme: scheme)
    }
}

// Capacitor's WebView plugin lets a page set the folder its web view serves, to any folder, and keeps it for every
// bridge to read. This one has the same name and no method, and takes its place.
@objc(NoWebViewPlugin)
final class NoWebViewPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "NoWebViewPlugin"
    let jsName = "WebView"
    let pluginMethods: [CAPPluginMethod] = []
}
