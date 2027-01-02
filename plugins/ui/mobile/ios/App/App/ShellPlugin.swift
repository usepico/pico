import Capacitor
import UIKit
import WebKit

// What the page of one host needs of the phone: the home file when the host is the home that bun run mobile started,
// its own pairing, and the pages it fetched from its pico, which PageStore keeps. The plugin is made for one host and
// answers for no other. The web view itself never leaves the page.
@objc(ShellPlugin)
final class ShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ShellPlugin"
    let jsName = "Shell"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(readHome)),
        CAPPluginMethod(#selector(readPairing)),
        CAPPluginMethod(#selector(writePairing)),
        CAPPluginMethod(#selector(pageStatus)),
        CAPPluginMethod(#selector(beginPage)),
        CAPPluginMethod(#selector(putPageFile)),
        CAPPluginMethod(#selector(finishPage)),
        CAPPluginMethod(#selector(pageOffered)),
        CAPPluginMethod(#selector(usePage)),
        CAPPluginMethod(#selector(pageStarted)),
        CAPPluginMethod(#selector(pageFailed)),
        CAPPluginMethod(#selector(atRoot)),
        CAPPluginMethod(#selector(showInstalledPage)),
        CAPPluginMethod(#selector(takeSession))
    ]

    private static let external: Set = ["http", "https", "mailto"]
    // Calls arrive on Capacitor's own queue, and this plugin can outlive its host's web view by a call in flight. What
    // those calls read is copied here and never changes; what is the main queue's is reached through the weak references.
    private let hostId: String
    private let isHome: Bool
    private let token: String?
    private let pages: PageStore
    private let pageView: PageView
    private let store: HostStore
    private weak var host: HostViewController?
    private weak var screen: HostScreen?

    init(host: HostViewController, screen: HostScreen) {
        hostId = host.hostId
        isHome = host.isHome
        token = host.token
        pages = host.pages
        pageView = host.pageView
        store = screen.store
        self.host = host
        self.screen = screen
        super.init()
    }

    override func load() {
        pageView.watchTrial()
    }

    // src/home-file.ts names the same path. Only the page of the home that bun run mobile started gets it.
    @objc func readHome(_ call: CAPPluginCall) {
        guard isHome else { return call.resolve() }
        do {
            call.resolve(["text": try String(contentsOf: HostScreen.homeFile, encoding: .utf8)])
        } catch CocoaError.fileReadNoSuchFile {
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    // Its own pairing, whatever the call brings.
    @objc func readPairing(_ call: CAPPluginCall) {
        guard !isHome else { return call.resolve() }
        switch store.state {
        case .unreadable(let problem): call.reject(HostProblem.unreadable(problem).localizedDescription)
        case .ready(let list):
            if let pairing = list.hosts.first(where: { $0.hostId == hostId })?.pairing {
                call.resolve(["text": pairing])
            } else {
                call.resolve()
            }
        }
    }

    // A page says only that pico no longer accepts the pairing it started with, for its own host.
    @objc func writePairing(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), !isHome, PairingText.isUnpairing(text, host: hostId) else {
            return call.reject("a page can only say that its own host unpaired it")
        }
        do {
            try store.change { $0.unpair(hostId, token: token) }
            DispatchQueue.main.async { [weak screen] in screen?.refresh() }
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    // The page wants to hear "leaving", which the app counts, or "host", which it hears once at once.
    @objc override func addListener(_ call: CAPPluginCall) {
        super.addListener(call)
        switch call.getString("eventName") {
        case "leaving": DispatchQueue.main.async { [weak host] in host?.listens() }
        case "host": DispatchQueue.main.async { [weak host] in host?.tellName(force: true) }
        case "openSession": DispatchQueue.main.async { [weak host] in host?.listensForOpen() }
        default: break
        }
    }

    // The page says whether it is at the bottom of its stack, where the app's bar shows. The answer is whether the app has a
    // bar for this host, which the home of bun run mobile has not.
    @objc func atRoot(_ call: CAPPluginCall) {
        guard let root = call.getBool("root") else { return call.reject("atRoot needs root") }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return call.reject("the app is closing") }
            host?.said(root: root)
            call.resolve(["bar": !isHome])
        }
    }

    // The page takes the session that the app was asked to open on it. It answers a session once, and nothing when the request
    // is moot.
    @objc func takeSession(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return call.resolve() }
            if let session = host?.takeSession() { call.resolve(["session": session]) } else { call.resolve() }
        }
    }

    // MARK: Pages. The page decides when to fetch and when to swap; PageStore decides everything about what is kept
    // and shown.

    @objc func pageStatus(_ call: CAPPluginCall) {
        call.resolve(["text": pages.status()])
    }

    @objc func beginPage(_ call: CAPPluginCall) {
        do {
            guard let text = call.getString("manifest"),
                  let manifest = try? JSONDecoder().decode(Manifest.self, from: Data(text.utf8)) else {
                throw PageProblem("beginPage needs the page's manifest")
            }
            call.resolve(["missing": try pages.begin(manifest)])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func putPageFile(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id"), let path = call.getString("path"),
                  let base64 = call.getString("base64") else { throw PageProblem("putPageFile needs an id, a path and the file") }
            try pages.put(id: id, path: path, base64: base64)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func finishPage(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id") else { throw PageProblem("finishPage needs an id") }
            call.resolve(["whole": try pages.finish(id: id)])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func pageOffered(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("pageOffered needs an id") }
        pages.offered(id)
        call.resolve()
    }

    @objc func usePage(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("usePage needs an id") }
        DispatchQueue.main.async { [self] in
            do {
                try pages.use(id, inFront: host.flatMap { screen?.isFront($0) } ?? false)
                pageView.show()
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func pageStarted(_ call: CAPPluginCall) {
        pages.started()
        DispatchQueue.main.async { [weak host] in host?.started() }
        pageView.watchTrial()
        call.resolve()
    }

    @objc func pageFailed(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak host] in host?.failed() }
        if pages.failed(call.getString("reason") ?? "it could not start") { pageView.show() }
        call.resolve()
    }

    // Either the page says it wrote what the app asked it to, or the user pressed Hosts, which opens the app's own page over
    // the host that shows. The page says which with pressed; a page from before does not, and Asks tells by the events
    // it has not answered. A host that does not show opens nothing.
    @objc func showInstalledPage(_ call: CAPPluginCall) {
        let pressed = call.getBool("pressed")
        DispatchQueue.main.async { [weak self] in
            if let host = self?.host, host.called(pressed: pressed), self?.screen?.isShown(host) == true {
                self?.screen?.openAppPage()
            }
            call.resolve()
        }
    }

    // The one file a frame of the page may load: the document that runs an HTML page in a frame of its own. Its
    // name is frameFile in plugins/ui/src/frame.ts.
    private static let frameDocument = "/frame.html"

    private static func sameDocument(_ url: URL, _ shown: URL?) -> Bool {
        guard let shown else { return false }
        return url.absoluteString.split(separator: "#", omittingEmptySubsequences: false).first
            == shown.absoluteString.split(separator: "#", omittingEmptySubsequences: false).first
    }

    // A link opened in a new window has no target frame.
    override func shouldOverrideLoad(_ action: WKNavigationAction) -> NSNumber? {
        guard let url = action.request.url else { return true }
        if let frame = action.targetFrame {
            if !frame.isMainFrame, let start = bridge?.config.appStartServerURL,
               url.scheme == start.scheme, url.host == start.host, url.path == Self.frameDocument {
                return NSNumber(value: false)
            }
            // Only the page's own address loads in the main frame, and only a load that goes on replaces the page: it
            // has heard nothing of the events its host asked of the page before it.
            let loads = frame.isMainFrame && url == bridge?.config.appStartServerURL
            if loads, action.navigationType == .reload || !Self.sameDocument(url, webView?.url) {
                host?.pageChanged()
            }
            return NSNumber(value: !loads)
        }
        if let scheme = url.scheme?.lowercased(), Self.external.contains(scheme) {
            UIApplication.shared.open(url)
        }
        return true
    }
}
