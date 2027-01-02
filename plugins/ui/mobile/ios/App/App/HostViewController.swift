import Capacitor
import UIKit
import WebKit

// One host's web view: its own Capacitor bridge, its own data store, its own pages, and a Shell plugin that is bound to
// this host and answers for no other. Everything of it but the ShellPlugin's own immutable parts runs on the main queue.
final class HostViewController: CAPBridgeViewController {
    let hostId: String
    let isHome: Bool
    // The token of the pairing this view started with: a page that says it was unpaired answers for that pairing only.
    let token: String?
    let pages: PageStore
    private(set) var pageView: PageView!
    private(set) weak var shell: ShellPlugin?
    private weak var screen: HostScreen?
    private var asks = Asks()
    // Where the page of this web view says it is. The state is the page's: a load, a reload, an ended web process and a
    // retirement clear it, and so does the name that was told.
    private(set) var root = PageRoot.loading
    private var told: String?
    // Whether the page of this web view asked to hear openSession. The page says so after its stack is there and before it
    // says where it is, so that a page that did not ask by then is one from before.
    private(set) var listensOpen = false
    // Until when the host's icon and name stand over the page while the page has said nothing.
    private var quietUntil = Date.distantPast
    // When the page first said something after it loaded, since its first list is not drawn yet when it says it.
    private var spokeAt: Date?
    private var capture: CaptureDenial?
    private var closed = false
    // Set while the host's next web view waits for this one to write what it keeps: the request to open a session belongs to
    // the next one then.
    var retiring = false

    // How long the app waits for a page to write what it keeps. The page gives up after three seconds.
    private static let limit = 5.0
    // How long a page that says nothing stays covered by the host's icon and name. After it, whatever the page draws shows.
    private static let patience = 5.0
    // How long they stand on after the page has spoken, for the page to draw what it shows first.
    private static let draw = 0.4

    init(screen: HostScreen, hostId: String, isHome: Bool, token: String?) {
        self.screen = screen
        self.hostId = hostId
        self.isHome = isHome
        self.token = token
        pages = PageStore(root: HostPaths.dir(hostId).appending(path: "pages"))
        super.init(nibName: nil, bundle: nil)
        pageView = PageView(store: pages)
        awaitPage()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        GuardedConfiguration(
            like: super.webViewConfiguration(for: instanceConfiguration), dataStore: HostPaths.dataStore(hostId))
    }

    override func capacitorDidLoad() {
        guard let screen else { return }
        let shell = ShellPlugin(host: self, screen: screen)
        self.shell = shell
        bridge?.registerPluginInstance(shell)
        bridge?.registerPluginInstance(NoWebViewPlugin())
        gateCalls(of: self, to: shell.jsName)
        if let view = webView, let inner = view.uiDelegate {
            let denial = CaptureDenial(inner)
            capture = denial
            view.uiDelegate = denial
        }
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

    // The page asked to hear "leaving".
    func listens() { asks.listen() }

    // Asks the page to write what it keeps, and runs done when it answers, or when the limit has passed. A page that does
    // not listen has nothing to write.
    func ask(then done: @escaping () -> Void = {}) {
        guard !closed, let id = asks.ask(then: done) else { return done() }
        shell?.notifyListeners("leaving", data: [:])
        stopWaiting(id)
    }

    // Runs done once the page has answered what it was asked so far, or when the limit has passed; at once when it
    // was asked nothing.
    func whenWritten(then done: @escaping () -> Void) {
        guard !closed, let id = asks.settled(then: done) else { return DispatchQueue.main.async(execute: done) }
        stopWaiting(id)
    }

    private func stopWaiting(_ id: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.limit) { [weak self] in self?.asks.stopWaiting(id)?() }
    }

    // A call of showInstalledPage; true when it is a press, which opens the app's own page.
    func called(pressed: Bool?) -> Bool {
        let (opens, released) = asks.call(pressed: pressed)
        released.forEach { $0() }
        return opens
    }

    // Whether a request to open a session is no longer this view's to keep or drop: the view is closed or gives way to another.
    private var givesWay: Bool { closed || retiring }

    // Whether the page in view is one pico built, which asks to hear openSession when it can take one. The app's own page,
    // which gets the host's page, does not, and the page it gets may.
    var fromPico: Bool { pages.showing != nil }

    // The web view loads another page, or the same one again.
    func pageChanged() {
        if root != .loading, fromPico, !givesWay { screen?.dropOpen(for: hostId) }
        listensOpen = false
        asks.pageChanged().forEach { $0() }
        root.changed()
        awaitPage()
        told = nil
        DispatchQueue.main.async { [weak screen] in screen?.refresh() }
    }

    // The host's icon and name stand over the page while it has said nothing, for five seconds at the most.
    var covered: Bool {
        guard Date() < quietUntil else { return false }
        return root == .loading || spokeAt.map { Date() < $0.addingTimeInterval(Self.draw) } == true
    }

    private func awaitPage() {
        quietUntil = Date().addingTimeInterval(Self.patience)
        spokeAt = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.patience + 0.05) { [weak screen] in screen?.refresh() }
    }

    // The page said that the one it tried could not start.
    func failed() {
        quietUntil = .distantPast
        screen?.refresh()
    }

    func said(root now: Bool) {
        if !listensOpen, fromPico, !givesWay { screen?.dropOpen(for: hostId) }
        spoke()
        root.said(root: now)
        screen?.refresh()
    }

    func started() {
        if !listensOpen, !givesWay { screen?.dropOpen(for: hostId) }
        spoke()
        root.started()
        screen?.refresh()
    }

    private func spoke() {
        guard root == .loading else { return }
        spokeAt = Date()
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.draw + 0.05) { [weak screen] in screen?.refresh() }
    }

    func listensForOpen() {
        listensOpen = true
    }

    // Tells a listening page that a request to open a session waits. The page takes it with takeSession, and the app
    // cannot take back what it sent, so the event carries no session.
    func announceOpen() {
        shell?.notifyListeners("openSession", data: [:])
    }

    // The session that the page is to open, once, and nothing when the request is moot.
    func takeSession() -> String? {
        guard !givesWay else { return nil }
        return screen?.takeOpen(for: hostId)
    }

    // Tells the page what the user calls this host, and its id, when that is not what it was told last. force is for a page
    // that has just asked to hear it. Never another host's: the name comes from this host's entry of the list.
    func tellName(force: Bool = false) {
        guard !closed, let screen, let name = screen.name(of: hostId) else { return }
        // The one number that a host's page hears of the others: how many sessions wait on them.
        let others = screen.othersNeedYou(hostId)
        let said = "\(name)\u{0}\(others)"
        guard force || said != told else { return }
        told = said
        shell?.notifyListeners("host", data: ["name": name, "hostId": hostId, "othersNeedYou": others])
    }

    // Takes the web view apart, so that nothing of it stays: not its page, its timers or its process.
    func close() {
        guard !closed else { return }
        closed = true
        pageView.stop()
        pageChanged()
        webView?.stopLoading()
        webView?.configuration.userContentController.removeAllScriptMessageHandlers()
        willMove(toParent: nil)
        view.removeFromSuperview()
        removeFromParent()
    }
}

// Passes a call of a page to Capacitor's bridge only when it is for the one plugin that page may use. Capacitor's own
// handler loads any CAPPlugin class by the name in the message, which gives the page the built-in WebView plugin and
// runs init() of plugins that have none.
final class GatedHandler: NSObject, WKScriptMessageHandler {
    private let inner: WKScriptMessageHandler
    private let plugin: String

    init(_ inner: WKScriptMessageHandler, plugin: String) {
        self.inner = inner
        self.plugin = plugin
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, CallGate.allows(message.body, plugin: plugin) else { return }
        inner.userContentController(controller, didReceive: message)
    }
}

// Puts the gate in front of the handler Capacitor registered on the web view. A bridge that is not Capacitor's own
// has no gate to put, and the app does not start with it.
func gateCalls(of controller: CAPBridgeViewController, to plugin: String) {
    guard let bridge = controller.bridge as? CapacitorBridge,
          let content = controller.webView?.configuration.userContentController else {
        fatalError("Capacitor's bridge has changed: its message handler cannot be gated")
    }
    content.removeScriptMessageHandler(forName: "bridge")
    content.add(GatedHandler(bridge.webViewDelegationHandler, plugin: plugin), name: "bridge")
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
                (self.controller as? HostViewController)?.pageChanged()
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
        (controller as? HostViewController)?.pageChanged()
        guard store.shownStopped("the web view ended while it started") else { return false }
        show()
        return true
    }

    func stop() {
        trial?.invalidate()
        trial = nil
    }
}

// Capacitor's delegate grants the camera and the microphone to any frame of the app's own origin, which every host's page
// has. This one answers those two questions and the one about motion sensors with a refusal, and passes everything else
// (alerts, confirm, prompt, window.open) on to Capacitor's. The scanner reads the camera natively, never through a page.
final class CaptureDenial: NSObject, WKUIDelegate {
    private let inner: WKUIDelegate
    private(set) var denied = 0

    init(_ inner: WKUIDelegate) { self.inner = inner }

    func webView(
        _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        denied += 1
        decisionHandler(.deny)
    }

    func webView(
        _ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        denied += 1
        decisionHandler(.deny)
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || inner.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        inner.responds(to: selector) ? inner : nil
    }
}

// Without the bar of arrows and Done over the keyboard, which would cover the message field while a
// hardware keyboard is in use.
final class ShellWebView: WKWebView {
    weak var pageView: PageView?
    // VoiceOver's escape gesture, which closes the sheet of hosts over the bar. The answer says whether it was used.
    var escaped: (() -> Bool)?
    // Whether the app's own page takes a touch at a point, which it does not over the host's page that it lies on.
    var takes: ((CGPoint) -> Bool)?
    override func accessibilityPerformEscape() -> Bool { escaped?() ?? false }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if let takes, !takes(point) { return nil }
        return super.hitTest(point, with: event)
    }
    override var inputAccessoryView: UIView? { nil }

    // Capacitor reloads the page when the web view's process ends, and nothing tells the app that it did. A page
    // on trial that ended it is refused, and the page before it loads in place of that reload. The page that starts
    // from nothing has heard none of the events its host asked of the page before it.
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
