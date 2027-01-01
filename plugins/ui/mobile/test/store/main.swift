// Compiled with the app's PageStore.swift and HostList.swift. Each run is one start of the app, and ends the process, so
// two runs are two starts and a kill between any two writes.
//
// "store <root> <op> [args]" works on one host's pages directory and prints one line of JSON with what the op
// answered and the state after it:
//
//   start                       shownAtStart
//   offered <id>
//   begin <manifest.json>       answers the missing paths
//   put <id> <path> <file>      keeps the bytes of file as the page's file path
//   finish <id>                 answers whether the page is ready
//   use <id> <front 0|1>
//   started | failed <reason> [showing id|-] | stopped <reason> | front <0|1>
//   wait <limit> <front:seconds>...   answers, for each stretch, whether the page on trial was refused by then
//   show                        pageToShow
//   status
//
// "asks <word>..." runs the words on one Asks: listen, ask:<name>, settled:<name>, answer (a call with no mark), answer-marked, press-marked, stop:<id>, change. It prints
// each answer, and the names of what ran, in order; a name ends in -now when it ran at once.
//
// "swipe offset <dx> <index> <count>" and "swipe landing <dx> <velocity> <width> <index> <count>" answer Swipe.offset and
// Swipe.landing. "root <word>..." runs the words on one PageRoot, from its start: said:root, said:deep, started, changed, and prints
// what each leaves and whether the bar shows.
//
// "names servable <path>", "names unpairing <text> <host id>" and "names gate <plugin> <json>" answer PageStore.isPageFile,
// PairingText.isUnpairing and CallGate.allows.
//
// "hosts <dir> <script.json> [--read-fails <text>] [--write-fails <text>] [--text <file>]" runs the ops of the script
// on the list kept in dir/list.json, as one start of the app, and prints each answer, the list after them, and the
// text kept. --text starts with that text kept, and --read-fails and --write-fails make the storage fail.
import Foundation

let arguments = Array(CommandLine.arguments.dropFirst())

func print(json: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: json, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
}

struct FileStorage: HostStorage {
    let file: URL
    var readFails: String?
    var writeFails: String?

    func read() throws -> String? {
        if let readFails { throw PageProblem(readFails) }
        return try? String(contentsOf: file, encoding: .utf8)
    }

    func write(_ text: String) throws {
        if let writeFails { throw PageProblem(writeFails) }
        try text.write(to: file, atomically: true, encoding: .utf8)
    }
}

func hostJSON(_ host: Host) -> [String: Any] {
    ["hostId": host.hostId, "hostName": host.hostName, "name": host.name, "pairing": host.pairing]
}

if arguments[0] == "hosts" {
    let dir = URL(filePath: arguments[1])
    var storage = FileStorage(file: dir.appending(path: "list.json"))
    var rest = Array(arguments.dropFirst(3))
    while let flag = rest.first {
        let value = rest[1]
        rest = Array(rest.dropFirst(2))
        switch flag {
        case "--read-fails": storage.readFails = value
        case "--write-fails": storage.writeFails = value
        case "--text": try! String(contentsOfFile: value, encoding: .utf8).write(to: storage.file, atomically: true, encoding: .utf8)
        default: exit(2)
        }
    }
    let hosts = HostStore(storage)
    let script = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(filePath: arguments[2]))) as! [[String: String]]
    var removed: Removed?
    var results: [Any] = []
    for step in script {
        do {
            switch step["op"]! {
            case "add": results.append(hostJSON(try hosts.change { try $0.add(pairing: step["pairing"]!) }))
            case "rename": try hosts.change { try $0.rename(step["id"]!, to: step["name"]!) }; results.append(NSNull())
            case "remove": removed = try hosts.change { try $0.remove(step["id"]!) }; results.append(NSNull())
            case "restore": results.append(try hosts.change { $0.restore(removed!) } as Any)
            case "show": try hosts.change { try $0.show(step["id"]!) }; results.append(NSNull())
            case "unpair": try hosts.change { $0.unpair(step["id"]!, token: step["token"]) }; results.append(NSNull())
            case "reload": hosts.reload(); results.append(NSNull())
            case "startOver": try hosts.startOver(); results.append(NSNull())
            default: exit(2)
            }
        } catch {
            results.append(["error": error.localizedDescription])
        }
    }
    let state: Any
    switch hosts.state {
    case .ready(let list): state = ["current": list.current.map { $0 as Any } ?? NSNull(), "hosts": list.hosts.map(hostJSON)]
    case .unreadable(let problem): state = ["unreadable": problem]
    }
    let kept = (try? String(contentsOf: storage.file, encoding: .utf8)).map { $0 as Any } ?? NSNull()
    print(json: ["results": results, "state": state, "kept": kept])
    exit(0)
}

if arguments[0] == "asks" {
    var asks = Asks()
    var ran: [String] = []
    var results: [Any] = []
    for word in arguments.dropFirst() {
        let parts = word.split(separator: ":").map(String.init)
        switch parts[0] {
        case "listen": asks.listen(); results.append(NSNull())
        case "ask":
            let id = asks.ask { ran.append(parts[1]) }
            if id == nil { ran.append(parts[1] + "-now") }
            results.append(id.map { $0 as Any } ?? NSNull())
        case "settled":
            let id = asks.settled { ran.append(parts[1]) }
            if id == nil { ran.append(parts[1] + "-now") }
            results.append(id.map { $0 as Any } ?? NSNull())
        case "answer", "answer-marked", "press-marked":
            let (opens, released) = asks.call(pressed: parts[0] == "answer" ? nil : parts[0] == "press-marked")
            released.forEach { $0() }
            results.append(opens ? "press" : "answered")
        case "stop": asks.stopWaiting(Int(parts[1])!)?(); results.append(NSNull())
        case "change": asks.pageChanged().forEach { $0() }; results.append(NSNull())
        default: exit(2)
        }
    }
    print(json: ["results": results, "ran": ran, "unanswered": asks.unanswered])
    exit(0)
}

if arguments[0] == "swipe" {
    let numbers = arguments.dropFirst(2).map { Double($0)! }
    switch arguments[1] {
    case "offset": print(json: ["answer": Swipe.offset(numbers[0], index: Int(numbers[1]), count: Int(numbers[2]))])
    case "landing":
        print(json: ["answer": Swipe.landing(dx: numbers[0], velocity: numbers[1], width: numbers[2], index: Int(numbers[3]), count: Int(numbers[4]))])
    default: exit(2)
    }
    exit(0)
}

if arguments[0] == "root" {
    var root = PageRoot.loading
    var results: [[String: Any]] = []
    for word in arguments.dropFirst() {
        switch word {
        case "said:root": root.said(root: true)
        case "said:deep": root.said(root: false)
        case "started": root.started()
        case "changed": root.changed()
        default: exit(2)
        }
        results.append(["state": "\(root)", "bar": root.showsBar])
    }
    print(json: ["results": results])
    exit(0)
}

if arguments[0] == "names" {
    switch arguments[1] {
    case "servable": print(json: ["answer": PageStore.isPageFile(path: arguments[2])])
    case "unpairing": print(json: ["answer": PairingText.isUnpairing(arguments[2], host: arguments[3])])
    case "gate": print(json: ["answer": CallGate.allows(try! JSONSerialization.jsonObject(with: Data(arguments[3].utf8), options: .fragmentsAllowed), plugin: arguments[2])])
    default: exit(2)
    }
    exit(0)
}

let store = PageStore(root: URL(filePath: arguments[0]))
var answer: Any = NSNull()
do {
    switch arguments[1] {
    case "start": answer = store.shownAtStart() ?? NSNull()
    case "offered": store.offered(arguments[2])
    case "begin":
        let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: URL(filePath: arguments[2])))
        answer = try store.begin(manifest)
    case "put":
        let bytes = try Data(contentsOf: URL(filePath: arguments[4]))
        try store.put(id: arguments[2], path: arguments[3], base64: bytes.base64EncodedString())
    case "finish": answer = try store.finish(id: arguments[2])
    case "use": try store.use(arguments[2], inFront: arguments[3] == "1")
    case "started": store.started()
    case "failed":
        // The page the web view shows: the shown one unless a third word names another, or "-" for the app's own.
        store.setShowing(arguments.count > 3 ? (arguments[3] == "-" ? nil : arguments[3]) : store.state.shown)
        answer = store.failed(arguments[2])
    case "stopped": answer = store.shownStopped(arguments[2])
    case "front": store.front(arguments[2] == "1")
    case "wait":
        // Each word after the limit is one stretch of time as front:seconds, such as 0:60 for a minute out of the front.
        let limit = Double(arguments[2])!
        store.setShowing(store.state.shown)
        answer = arguments.dropFirst(3).map { stretch -> Bool in
            let parts = stretch.split(separator: ":")
            store.front(parts[0] == "1")
            return store.wait(Double(parts[1])!, limit: limit)
        }
    case "show": answer = store.pageToShow() ?? NSNull()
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
