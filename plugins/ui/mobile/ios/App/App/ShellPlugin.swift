import Capacitor
import UIKit

// What the page needs of the phone: the home file, and links that open outside the app. The web view
// itself never leaves the page.
@objc(ShellPlugin)
final class ShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "ShellPlugin"
    let jsName = "Shell"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(#selector(readHome))]

    private static let external: Set = ["http", "https", "mailto"]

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
