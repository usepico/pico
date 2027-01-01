import AVFoundation
import Capacitor
import UIKit

// What the app's own page needs of the phone: the list of hosts and every change of it, the camera, the phone's name, and the
// link that opened the app. Only the app's own web view has this plugin.
@objc(HostsPlugin)
final class HostsPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "HostsPlugin"
    let jsName = "Hosts"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(#selector(list)),
        CAPPluginMethod(#selector(add)),
        CAPPluginMethod(#selector(rename)),
        CAPPluginMethod(#selector(remove)),
        CAPPluginMethod(#selector(restore)),
        CAPPluginMethod(#selector(show)),
        CAPPluginMethod(#selector(close)),
        CAPPluginMethod(#selector(open)),
        CAPPluginMethod(#selector(closeForm)),
        CAPPluginMethod(#selector(sheet)),
        CAPPluginMethod(#selector(marks)),
        CAPPluginMethod(#selector(pairings)),
        CAPPluginMethod(#selector(unpair)),
        CAPPluginMethod(#selector(counts)),
        CAPPluginMethod(#selector(openSession)),
        CAPPluginMethod(#selector(readAgain)),
        CAPPluginMethod(#selector(startOver)),
        CAPPluginMethod(#selector(scan)),
        CAPPluginMethod(#selector(deviceName)),
        CAPPluginMethod(#selector(pendingLink))
    ]

    private weak var screen: HostScreen?

    init(screen: HostScreen) {
        self.screen = screen
        super.init()
    }

    // The screen is the main queue's, so every call is answered there. A failure is a text a person can read.
    private func onMain(_ call: CAPPluginCall, _ work: @escaping (HostScreen) throws -> JSObject?) {
        DispatchQueue.main.async { [weak self] in
            guard let screen = self?.screen else { return call.reject("the app is closing") }
            do {
                if let answer = try work(screen) { call.resolve(answer) } else { call.resolve() }
            } catch HostProblem.taken(let name) {
                call.reject(HostProblem.taken(name).localizedDescription, "taken")
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    // The state of the list as the page shows it. A host's token and keys stay here.
    @objc func list(_ call: CAPPluginCall) {
        onMain(call) { screen in
            if screen.isHome { return ["_tag": "Home"] }
            switch screen.store.state {
            case .unreadable(let problem): return ["_tag": "Unreadable", "problem": problem]
            case .ready(let list):
                let hosts: [JSObject] = list.hosts.map { host in
                    let pairing = PairingText(host.pairing)
                    return [
                        "hostId": host.hostId,
                        "name": host.name,
                        "hostName": host.hostName,
                        "paired": pairing?.paired ?? false,
                        "relays": pairing?.relays ?? []
                    ]
                }
                var state: JSObject = ["_tag": "Ready", "hosts": hosts, "current": list.current ?? NSNull()]
                state["pending"] = screen.pendingName.map { ["name": $0] } ?? NSNull()
                state["bar"] = !screen.pageIsBar ? "none" : screen.barVisible ? "shown" : "away"
                state["sheet"] = screen.sheetOpen
                state["form"] = screen.cover == .form
                return state
            }
        }
    }

    // The pairings of every host, tokens included, for the connections that count. Only this page has the call. The clock is how
    // a time shows on this phone.
    @objc func pairings(_ call: CAPPluginCall) {
        onMain(call) { screen in
            let template = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: .current) ?? ""
            return [
                "front": screen.isInFront,
                "clock": [
                    "locale": Locale.current.identifier(.bcp47),
                    "hour12": template.contains("a"),
                    "timeZone": TimeZone.current.identifier
                ],
                "pairings": screen.pairings()
            ]
        }
    }

    // Records that pico no longer accepts the pairing with this token.
    @objc func unpair(_ call: CAPPluginCall) {
        guard let id = call.getString("hostId"), let token = call.getString("token") else {
            return call.reject("unpair needs a host and a token")
        }
        onMain(call) { screen in
            try screen.unpair(id, token: token)
            return nil
        }
    }

    // How many sessions wait on each host that is connected.
    @objc func counts(_ call: CAPPluginCall) {
        guard let given = call.getObject("waiting") else { return call.reject("counts needs waiting") }
        var waiting: [String: Int] = [:]
        for (id, value) in given {
            if let number = value as? NSNumber { waiting[id] = min(max(number.intValue, 0), 9999) }
        }
        onMain(call) { screen in
            screen.setWaiting(waiting)
            return nil
        }
    }

    // Switches to a host and opens a session on its page.
    @objc func openSession(_ call: CAPPluginCall) {
        guard let id = call.getString("hostId"), let session = call.getString("session") else {
            return call.reject("openSession needs a host and a session")
        }
        onMain(call) { screen in
            screen.openSession(id, session)
            return nil
        }
    }

    @objc func add(_ call: CAPPluginCall) {
        guard let pairing = call.getString("pairing") else { return call.reject("add needs the pairing") }
        onMain(call) { screen in
            try screen.add(pairing: pairing)
            return nil
        }
    }

    @objc func rename(_ call: CAPPluginCall) {
        guard let id = call.getString("hostId"), let name = call.getString("name") else {
            return call.reject("rename needs a host and a name")
        }
        onMain(call) { screen in
            try screen.rename(id, to: name)
            return nil
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        guard let id = call.getString("hostId") else { return call.reject("remove needs a host") }
        onMain(call) { screen in ["name": try screen.remove(id)] }
    }

    @objc func restore(_ call: CAPPluginCall) {
        onMain(call) { screen in
            try screen.restore()
            return nil
        }
    }

    @objc func show(_ call: CAPPluginCall) {
        guard let id = call.getString("hostId") else { return call.reject("show needs a host") }
        let tellsUser = call.getBool("tell") == true
        onMain(call) { screen in
            do {
                try screen.show(id)
            } catch where tellsUser {
                screen.tell("Could not open \(screen.name(of: id) ?? "the host")", error.localizedDescription)
            }
            return nil
        }
    }

    // Opens the Hosts screen, over the sheet when it is open, or with form only the form that adds a host.
    @objc func open(_ call: CAPPluginCall) {
        let form = call.getBool("form") ?? false
        onMain(call) { screen in
            if form { screen.openForm() } else { screen.openAppPage() }
            return nil
        }
    }

    // The form that adds a host has closed: back to the bar when it was opened over it.
    @objc func closeForm(_ call: CAPPluginCall) {
        onMain(call) { screen in
            screen.closeForm()
            return nil
        }
    }

    // The page opens the sheet of hosts over the bar, which makes the page as tall as the screen, or closes it.
    @objc func sheet(_ call: CAPPluginCall) {
        guard let open = call.getBool("open") else { return call.reject("sheet needs open") }
        onMain(call) { screen in
            screen.setSheet(open)
            return nil
        }
    }

    // The pictures of each host's icon, a light one and a dark one as base64 PNG, which the page drew, for the host that has no
    // page to show yet.
    @objc func marks(_ call: CAPPluginCall) {
        guard let list = call.getArray("marks", JSObject.self) else { return call.reject("marks needs the marks") }
        onMain(call) { screen in
            var marks: [String: [UIImage]] = [:]
            for entry in list {
                guard let id = entry["hostId"] as? String,
                      let light = (entry["light"] as? String).flatMap({ Data(base64Encoded: $0) }).flatMap({ UIImage(data: $0, scale: 3) }),
                      let dark = (entry["dark"] as? String).flatMap({ Data(base64Encoded: $0) }).flatMap({ UIImage(data: $0, scale: 3) })
                else { continue }
                marks[id] = [light, dark]
            }
            screen.remember(marks: marks)
            return nil
        }
    }

    // Goes back to the host that shows, when there is one.
    @objc func close(_ call: CAPPluginCall) {
        onMain(call) { screen in
            screen.closeAppPage()
            return nil
        }
    }

    @objc func readAgain(_ call: CAPPluginCall) {
        onMain(call) { screen in
            screen.readAgain()
            return nil
        }
    }

    @objc func startOver(_ call: CAPPluginCall) {
        onMain(call) { screen in
            try screen.startOver()
            return nil
        }
    }

    @objc func deviceName(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["name": UIDevice.current.name]) }
    }

    // Answers the text of the QR code, or none when the user cancels. The codes of a refusal are the ones
    // src/hosts/shell.ts knows.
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

    // The link that opened the app, which only this page takes. It carries a pairing secret.
    @objc func pendingLink(_ call: CAPPluginCall) {
        guard let link = HostScreen.heldLink else { return call.resolve() }
        HostScreen.heldLink = nil
        call.resolve(["url": link])
    }
}
