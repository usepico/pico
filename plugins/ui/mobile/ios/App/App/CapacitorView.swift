import SwiftUI
import Capacitor
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ShellViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

private final class ShellViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(ShellPlugin())
        PageView.controller = self
        PageView.observeApp()
        // The page the app stored for its pico shows in place of the one it came with, and no page loads twice.
        if let id = PageStore.shared.shownAtStart(PicoIdentity.current()) {
            bridge?.setServerBasePath(PageStore.shared.path(of: id))
        }
    }

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        ShellWebView(frame: frame, configuration: configuration)
    }
}

// What the web view shows: the page PageStore names, or the one the app came with. A page that is on trial is
// refused when it has not said that it started within ten seconds in which the app was in front and showed it: iOS stops a web
// view in the background, and a page that goes in there would be refused for nothing.
enum PageView {
    private static let limit = 10.0
    private static let tick = 0.25
    nonisolated(unsafe) static weak var controller: CAPBridgeViewController?
    nonisolated(unsafe) private static var trial: Timer?
    nonisolated(unsafe) private static var elapsed = 0.0
    nonisolated(unsafe) private static var background = UIBackgroundTaskIdentifier.invalid

    private static var installed: String {
        Bundle.main.url(forResource: "public", withExtension: nil)!.path
    }

    static var isActive: Bool {
        let read = { UIApplication.shared.applicationState == .active }
        return Thread.isMainThread ? read() : DispatchQueue.main.sync(execute: read)
    }

    private static func path() -> String {
        let store = PageStore.shared
        if !store.detour, let id = store.state.shown,
           FileManager.default.fileExists(atPath: store.path(of: id) + "/index.html") {
            return store.path(of: id)
        }
        return installed
    }

    // Loads the page that should show now. Every page serves its files under the same names, and the web view
    // would give the module of the page before from its memory cache, so its caches go first.
    static func show() {
        DispatchQueue.main.async {
            let store = controller?.webView?.configuration.websiteDataStore ?? WKWebsiteDataStore.default()
            let caches: Set<String> = [WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeDiskCache]
            store.removeData(ofTypes: caches, modifiedSince: .distantPast) {
                controller?.setServerBasePath(path: path())
                elapsed = 0
                watchTrial()
            }
        }
    }

    // Counts the time a page on trial has been in front, and refuses it at the limit.
    static func watchTrial() {
        DispatchQueue.main.async {
            trial?.invalidate()
            trial = nil
            guard PageStore.shared.isTrying() else { return }
            trial = Timer.scheduledTimer(withTimeInterval: tick, repeats: true) { _ in
                guard UIApplication.shared.applicationState == .active, PageStore.shared.counting else { return }
                elapsed += tick
                if elapsed >= limit,
                   PageStore.shared.failed("it did not say that it started within \(Int(limit)) seconds") {
                    show()
                }
            }
        }
    }

    // The web view's process ended, and the web view is about to load the same page again.
    static func processEnded() -> Bool {
        guard PageStore.shared.shownStopped("the web view ended while it started") else { return false }
        show()
        return true
    }

    static func observeApp() {
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
            PageStore.shared.front(false)
            // The page may still be handing over, and the app is suspended soon after it leaves the front.
            background = UIApplication.shared.beginBackgroundTask {
                UIApplication.shared.endBackgroundTask(background)
                background = .invalid
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 8) { endBackground() }
        }
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            PageStore.shared.front(true)
            endBackground()
        }
    }

    private static func endBackground() {
        guard background != .invalid else { return }
        UIApplication.shared.endBackgroundTask(background)
        background = .invalid
    }
}

// Without the bar of arrows and Done over the keyboard, which would cover the message field while a
// hardware keyboard is in use.
private final class ShellWebView: WKWebView {
    override var inputAccessoryView: UIView? { nil }

    // Capacitor reloads the page when the web view's process ends, and nothing tells the app that it did. A page
    // on trial that ended it is refused, and the page before it loads in place of that reload.
    override func reload() -> WKNavigation? {
        PageView.processEnded() ? nil : super.reload()
    }
}
