// Compiled with the app's PageStore.swift, PicoIdentity.swift and SavedPairing.swift. Each run is one start of the
// app on the pages directory root: "store <root> <identity> <op> [args]", and prints one line of JSON with what the
// op answered and the state after it. A run ends the process, so two runs are two starts and a kill between
// any two writes.
//
//   identity: a name, "none", or "unknown"
//   start                       shownAtStart
//   offered <id>
//   begin <manifest.json>       answers the missing paths
//   put <id> <path> <file>      keeps the bytes of file as the page's file path
//   finish <id>                 answers whether the page is ready
//   use <id> <front 0|1>
//   link <link> <showing id|->...   holds the link and asks for it as each page that shows
//   started | failed <reason> [showing id|-] | stopped <reason> | front <0|1> | detour <0|1> (answers the page to show then)
//   show                        pageToShow
//   status
//   resolve <home> <pairing>    PicoIdentity.resolve, each as absent, failed or the text
import Foundation

let arguments = Array(CommandLine.arguments.dropFirst())

func identity(_ name: String) -> Identity {
    switch name {
    case "none": return .none
    case "unknown": return .unknown
    default: return .pico(name)
    }
}

func read(_ text: String) -> PicoIdentity.Read {
    switch text {
    case "absent": return .absent
    case "failed": return .failed
    default: return .text(text)
    }
}

func print(json: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: json, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
}

if arguments[2] == "resolve" {
    switch PicoIdentity.resolve(home: read(arguments[3]), pairing: read(arguments[4])) {
    case .pico(let name): print(json: ["identity": "pico", "name": name])
    case .none: print(json: ["identity": "none"])
    case .unknown: print(json: ["identity": "unknown"])
    }
    exit(0)
}

let store = PageStore(root: URL(filePath: arguments[0]))
let who = identity(arguments[1])
var answer: Any = NSNull()
do {
    switch arguments[2] {
    case "start": answer = store.shownAtStart(who) ?? NSNull()
    case "offered": store.offered(arguments[3])
    case "begin":
        let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: URL(filePath: arguments[3])))
        answer = try store.begin(manifest, who)
    case "put":
        let bytes = try Data(contentsOf: URL(filePath: arguments[5]))
        try store.put(id: arguments[3], path: arguments[4], base64: bytes.base64EncodedString())
    case "finish": answer = try store.finish(id: arguments[3], who)
    case "use": try store.use(arguments[3], inFront: arguments[4] == "1")
    case "started": store.started()
    case "failed":
        // The page the web view shows: the shown one unless a fifth word names another, or "-" for the app's own.
        store.setShowing(arguments.count > 4 ? (arguments[4] == "-" ? nil : arguments[4]) : store.state.shown)
        answer = store.failed(arguments[3])
    case "link":
        // Holds the link, then asks for it once for each word after it, as the page that shows: an id, or "-".
        store.hold(arguments[3])
        answer = arguments.dropFirst(4).map { showing -> Any in
            store.setShowing(showing == "-" ? nil : showing)
            return store.takeLink() ?? NSNull()
        }
    case "started": store.started()
    case "failed":
        // The page the web view shows: the shown one unless a fifth word names another, or "-" for the app's own.
        store.setShowing(arguments.count > 4 ? (arguments[4] == "-" ? nil : arguments[4]) : store.state.shown)
        answer = store.failed(arguments[3])
    case "hold": store.hold(arguments[3])
    case "takelink":
        store.setShowing(arguments[3] == "-" ? nil : arguments[3])
        answer = store.takeLink() ?? NSNull()
    case "stopped": answer = store.shownStopped(arguments[3])
    case "front": store.front(arguments[3] == "1")
    case "detour":
        store.setDetour(arguments[3] == "1")
        answer = store.pageToShow() ?? NSNull()
    case "show": answer = store.pageToShow() ?? NSNull()
    case "belong": answer = store.belong(to: who)
    case "status": break
    default: exit(2)
    }
} catch {
    print(json: ["error": error.localizedDescription])
    exit(1)
}
let status = try JSONSerialization.jsonObject(with: Data(store.status().utf8))
let files = ((try? FileManager.default.contentsOfDirectory(atPath: arguments[0])) ?? []).sorted()
let fetching = ((try? FileManager.default.contentsOfDirectory(atPath: arguments[0] + "/.fetch")) ?? []).sorted()
let state = (try? Data(contentsOf: URL(filePath: arguments[0] + "/state.json"))).flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? NSNull()
print(json: ["answer": answer, "status": status, "dirs": files.filter { $0 != "state.json" && $0 != ".fetch" }, "fetching": fetching, "state": state])
