import AVFoundation
import Capacitor
import UIKit

// What the page needs of the phone: the home file, the saved pairing, the phone's name, the camera, the
// links that open this app, links that open outside it, and the pages it fetched from pico, which PageStore
// keeps. The web view itself never leaves the page.
@objc(ShellPlugin)
final class ShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ShellPlugin"
    let jsName = "Shell"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(readHome)),
        CAPPluginMethod(#selector(readPairing)),
        CAPPluginMethod(#selector(writePairing)),
        CAPPluginMethod(#selector(deviceName)),
        CAPPluginMethod(#selector(scan)),
        CAPPluginMethod(#selector(pageStatus)),
        CAPPluginMethod(#selector(beginPage)),
        CAPPluginMethod(#selector(putPageFile)),
        CAPPluginMethod(#selector(finishPage)),
        CAPPluginMethod(#selector(pageOffered)),
        CAPPluginMethod(#selector(usePage)),
        CAPPluginMethod(#selector(pageStarted)),
        CAPPluginMethod(#selector(pageFailed)),
        CAPPluginMethod(#selector(showInstalledPage)),
        CAPPluginMethod(#selector(showStoredPage)),
        CAPPluginMethod(#selector(pendingLink))
    ]

    private static let leaveLimit = 4.0
    // The fallback that leaves a page that does not ask for the app's own page after a link.
    private var leaveTimer: DispatchWorkItem?
    private static let external: Set = ["http", "https", "mailto"]

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(opened), name: .capacitorOpenURL, object: nil)
        PageView.watchTrial()
    }

    // src/home-file.ts names the same path.
    @objc func readHome(_ call: CAPPluginCall) {
        let file = URL.libraryDirectory.appending(path: "pico-home.json")
        do {
            call.resolve(["text": try String(contentsOf: file, encoding: .utf8)])
        } catch CocoaError.fileReadNoSuchFile {
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func readPairing(_ call: CAPPluginCall) {
        do {
            if let text = try SavedPairing.read() { call.resolve(["text": text]) } else { call.resolve() }
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func writePairing(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else { return call.reject("writePairing needs a text") }
        do {
            try SavedPairing.write(text)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func deviceName(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["name": UIDevice.current.name]) }
    }

    // MARK: Pages. The page decides when to fetch and when to swap; PageStore decides everything about what is kept
    // and shown.

    @objc func pageStatus(_ call: CAPPluginCall) {
        PageStore.shared.belong(to: PicoIdentity.current())
        call.resolve(["text": PageStore.shared.status()])
    }

    @objc func beginPage(_ call: CAPPluginCall) {
        do {
            guard let text = call.getString("manifest"),
                  let manifest = try? JSONDecoder().decode(Manifest.self, from: Data(text.utf8)) else {
                throw PageProblem("beginPage needs the page's manifest")
            }
            call.resolve(["missing": try PageStore.shared.begin(manifest, PicoIdentity.current())])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func putPageFile(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id"), let path = call.getString("path"),
                  let base64 = call.getString("base64") else { throw PageProblem("putPageFile needs an id, a path and the file") }
            try PageStore.shared.put(id: id, path: path, base64: base64)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func finishPage(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id") else { throw PageProblem("finishPage needs an id") }
            call.resolve(["whole": try PageStore.shared.finish(id: id, PicoIdentity.current())])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func pageOffered(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { return call.reject("pageOffered needs an id") }
        PageStore.shared.offered(id)
        call.resolve()
    }

    // While the app shows its own page for pairing, a page that is ready waits: it stays ready, and the page it
    // replaced uses it when the user goes back to that page.
    @objc func usePage(_ call: CAPPluginCall) {
        do {
            guard let id = call.getString("id") else { throw PageProblem("usePage needs an id") }
            if !PageStore.shared.detour {
                try PageStore.shared.use(id, inFront: PageView.isActive)
                PageView.show()
            }
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func pageStarted(_ call: CAPPluginCall) {
        PageStore.shared.started()
        PageView.watchTrial()
        call.resolve()
    }

    @objc func pageFailed(_ call: CAPPluginCall) {
        if PageStore.shared.failed(call.getString("reason") ?? "it could not start") { PageView.show() }
        call.resolve()
    }

    @objc func showInstalledPage(_ call: CAPPluginCall) {
        leaveTimer?.cancel()
        if PageStore.shared.state.shown != nil { PageStore.shared.setDetour(true) }
        PageView.show()
        call.resolve()
    }

    @objc func showStoredPage(_ call: CAPPluginCall) {
        leaveTimer?.cancel()
        PageStore.shared.dropLink()
        PageStore.shared.setDetour(false)
        PageStore.shared.belong(to: PicoIdentity.current())
        PageView.show()
        call.resolve()
    }

    // Answers the text of the QR code, or none when the user cancels. The codes of a refusal are the ones
    // src/page/page.ts knows.
    @objc func scan(_ call: CAPPluginCall) {
        guard let camera = AVCaptureDevice.default(for: .video) else {
            return call.reject("this device has no camera", "noCamera")
        }
        AVCaptureDevice.requestAccess(for: .video) { granted in
            guard granted else { return call.reject("camera access is off", "denied") }
            DispatchQueue.main.async {
                // A second tap lands here while the first one's scanner is open or on its way.
                guard let page = self.bridge?.viewController, page.presentedViewController == nil else {
                    return call.resolve()
                }
                do {
                    let scanner = try ScannerViewController(camera: camera) { text in
                        if let text { call.resolve(["text": text]) } else { call.resolve() }
                    }
                    page.present(scanner, animated: true)
                } catch {
                    call.reject(error.localizedDescription)
                }
            }
        }
    }

    // The link that opened the app, which the app's own page takes once it has loaded. A link carries the pairing
    // secret, so a stored page, which is pico's own and the user's plugins, is told no more than that it is about to go.
    @objc func pendingLink(_ call: CAPPluginCall) {
        if let url = PageStore.shared.takeLink() { call.resolve(["url": url]) } else { call.resolve() }
    }

    // A link that opens the app arrives before the page listens, so it is kept until the page does.
    @objc private func opened(_ notification: Notification) {
        guard let url = (notification.object as? [String: Any])?["url"] as? URL else { return }
        // Only the app's own page pairs, so a page that was stored gives way to it.
        guard PageStore.shared.state.shown != nil && !PageStore.shared.detour else {
            notifyListeners("link", data: ["url": url.absoluteString], retainUntilConsumed: true)
            return
        }
        PageStore.shared.hold(url.absoluteString)
        // The page that is shown first writes what it keeps, and then asks for the app's own page. One that
        // does not ask in time is left all the same, unless the user already went on.
        notifyListeners("leaving", data: [:])
        leaveTimer?.cancel()
        let timer = DispatchWorkItem {
            guard !PageStore.shared.detour else { return }
            PageStore.shared.setDetour(true)
            PageView.show()
        }
        leaveTimer = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.leaveLimit, execute: timer)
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
