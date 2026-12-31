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
        CAPPluginMethod(#selector(showInstalledPage))
    ]

    private static let external: Set = ["http", "https", "mailto"]
    private unowned let host: HostViewController
    private unowned let screen: HostScreen

    init(host: HostViewController, screen: HostScreen) {
        self.host = host
        self.screen = screen
        super.init()
    }

    override func load() {
        host.pageView.watchTrial()
    }

    // src/home-file.ts names the same path. Only the page of the home that bun run mobile started gets it.
    @objc func readHome(_ call: CAPPluginCall) {
        guard host.isHome else { return call.resolve() }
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
        guard !host.isHome else { return call.resolve() }
        switch screen.store.state {
        case .unreadable(let problem): call.reject(HostProblem.unreadable(problem).localizedDescription)
        case .ready(let list):
            if let pairing = list.hosts.first(where: { $0.hostId == host.hostId })?.pairing {
                call.resolve(["text": pairing])
            } else {
                call.resolve()
            }
        }
    }

    // A page says only that pico no longer accepts the pairing it started with, for its own host.
    @objc func writePairing(_ call: CAPPluginCall) {
        guard let text = call.getString("text"), !host.isHome, PairingText.isUnpairing(text, host: host.hostId) else {
            return call.reject("a page can only say that its own host unpaired it")
        }
        do {
            try screen.store.change { $0.unpair(host.hostId, token: host.token) }
            screen.listChanged()
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    // MARK: Pages. The page decides when to fetch and when to swap; PageStore decides everything about what is kept
    // and shown.

    @objc func pageStatus(_ call: CAPPluginCall) {
        call.resolve(["text": host.pages.status()])
    }

    @objc func beginPage(_ call: CAPPluginCall) {
        do {
            guard let text = call.getString("manifest"),
                  let manifest = try? JSONDecoder().decode(Manifest.self, from: Data(text.utf8)) else {
                throw PageProblem("beginPage needs the page's manifest")
            }
            call.resolve(["missing": try host.pages.begin(manifest)])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func putPageFile(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id"), let path = call.getString("path"),
                  let base64 = call.getString("base64") else { throw PageProblem("putPageFile needs an id, a path and the file") }
            try host.pages.put(id: id, path: path, base64: base64)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func finishPage(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id") else { throw PageProblem("finishPage needs an id") }
            call.resolve(["whole": try host.pages.finish(id: id)])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func pageOffered(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("pageOffered needs an id") }
        host.pages.offered(id)
        call.resolve()
    }

    @objc func usePage(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id") else { throw PageProblem("usePage needs an id") }
            try host.pages.use(id, inFront: screen.isFront(host))
            host.pageView.show()
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func pageStarted(_ call: CAPPluginCall) {
        host.pages.started()
        host.pageView.watchTrial()
        call.resolve()
    }

    @objc func pageFailed(_ call: CAPPluginCall) {
        if host.pages.failed(call.getString("reason") ?? "it could not start") { host.pageView.show() }
        call.resolve()
    }

    // The app's own page opens over the host that shows. A page that the app asked to write what it keeps says the same
    // when it has, and that is its answer. A host that does not show asks for nothing.
    @objc func showInstalledPage(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            if host.isSettling {
                host.answered()
            } else if screen.isShown(host) {
                screen.openAppPage()
            }
            call.resolve()
        }
    }

    // The one file a frame of the page may load: the document that runs an HTML page in a frame of its own. Its
    // name is frameFile in plugins/ui/src/frame.ts.
    private static let frameDocument = "/frame.html"

    // A link opened in a new window has no target frame.
    override func shouldOverrideLoad(_ action: WKNavigationAction) -> NSNumber? {
        guard let url = action.request.url else { return true }
        if let frame = action.targetFrame {
            if !frame.isMainFrame, let start = bridge?.config.appStartServerURL,
               url.scheme == start.scheme, url.host == start.host, url.path == Self.frameDocument {
                return NSNumber(value: false)
            }
            return NSNumber(value: !frame.isMainFrame || url != bridge?.config.appStartServerURL)
        }
        if let scheme = url.scheme?.lowercased(), Self.external.contains(scheme) {
            UIApplication.shared.open(url)
        }
        return true
    }
}
