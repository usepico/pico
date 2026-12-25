import AVFoundation
import Capacitor
import UIKit

// What the page needs of the phone: the home file, the saved pairing, the phone's name, the camera, the
// links that open this app, and links that open outside it. The web view itself never leaves the page.
@objc(ShellPlugin)
final class ShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ShellPlugin"
    let jsName = "Shell"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(readHome)),
        CAPPluginMethod(#selector(readPairing)),
        CAPPluginMethod(#selector(writePairing)),
        CAPPluginMethod(#selector(deviceName)),
        CAPPluginMethod(#selector(scan))
    ]

    private static let external: Set = ["http", "https", "mailto"]

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(opened), name: .capacitorOpenURL, object: nil)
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

    // A link that opens the app arrives before the page listens, so it is kept until the page does.
    @objc private func opened(_ notification: Notification) {
        guard let url = (notification.object as? [String: Any])?["url"] as? URL else { return }
        notifyListeners("link", data: ["url": url.absoluteString], retainUntilConsumed: true)
    }

    // A link opened in a new window has no target frame.
    override func shouldOverrideLoad(_ action: WKNavigationAction) -> NSNumber? {
        guard let url = action.request.url else { return true }
        if let frame = action.targetFrame {
            return NSNumber(value: !frame.isMainFrame || url != bridge?.config.appStartServerURL)
        }
        if let scheme = url.scheme?.lowercased(), Self.external.contains(scheme) {
            UIApplication.shared.open(url)
        }
        return true
    }
}
