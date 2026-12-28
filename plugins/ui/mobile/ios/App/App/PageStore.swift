import CryptoKit
import Foundation

// The pages the phone fetched from the pico it is paired with. Every state is a file under Library/pages, so the
// app decides what to show from what is on disk and being killed at any point leaves a state that the next start
// reads the same way:
//
//   pages/state.json      which page is shown, the one before it while the shown one is on trial, the whole page
//                         that waits for its moment (ready), whether the shown one is on trial, and the latest
//                         one that was refused; replaced as a whole
//   pages/<id>/           a whole page: its files and the manifest it was kept under (.manifest.json). It
//                         appears only by renaming pages/.fetch/<id>, once every file matched its sha256
//   pages/.fetch/<id>/    the files of a page that are held so far
//
// Only the shown page and the ready one are whole, and the one before the shown page while that is on trial.
// A page that is ready goes on trial at once when the app starts, and no page of another pico is kept.
struct PageFile: Codable, Equatable {
    let path: String
    let sha256: String
    let size: Int
}

struct Manifest: Codable {
    let id: String
    let files: [PageFile]
}

struct Trying: Codable, Equatable {
    var id: String
    // The app was in front when this page last was on trial. A page that ends the app while it starts is
    // refused only when it was in front: iOS ends a suspended app too, and that is no fault of the page.
    var inFront: Bool
}

struct Refused: Codable, Equatable {
    var id: String
    var reason: String
}

struct State: Codable, Equatable {
    // Which pico these pages came from.
    var pico: String?
    var shown: String?
    var before: String?
    var ready: String?
    var trying: Trying?
    var refused: Refused?
}

struct PageProblem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

final class PageStore: @unchecked Sendable {
    static let shared = PageStore(root: URL.libraryDirectory.appending(path: "pages"))

    private static let manifestName = ".manifest.json"
    private let root: URL
    private let lock = NSRecursiveLock()
    private(set) var state = State()
    // The app shows its own page for pairing, from a page it has stored.
    private(set) var detour = false
    // The page the web view shows now: a stored page, or nil for the app's own page.
    private(set) var showing: String?
    // The link that opened the app while a stored page was in front, kept for the app's own page.
    private var heldLink: String?
    // The app is in front. The trial of a page counts only while the app is in front and shows that page.
    private var appFront = true
    var counting: Bool { lock.withLock { appFront && !detour } }

    init(root: URL) {
        self.root = root
        let fm = FileManager.default
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var mutableRoot = root
        try? mutableRoot.setResourceValues(excluded)
        if let data = try? Data(contentsOf: root.appending(path: "state.json")),
           let saved = try? JSONDecoder().decode(State.self, from: data) {
            state = saved
        }
    }

    // MARK: Names

    static func isId(_ id: String) -> Bool {
        id.range(of: "^[0-9a-f]{12}$", options: .regularExpression) != nil
    }

    // A page's files sit side by side, so a name is one path component that cannot climb out of the page.
    static func isFileName(_ name: String) -> Bool {
        name.range(of: "^[A-Za-z0-9][A-Za-z0-9_+@.-]*$", options: .regularExpression) != nil
            && !name.contains("..")
    }

    private func dir(_ id: String) -> URL { root.appending(path: id) }
    private func fetching(_ id: String) -> URL { root.appending(path: ".fetch").appending(path: id) }

    func path(of id: String) -> String { dir(id).path }

    // The page the web view loads: the shown one while it has its files, unless the app shows its own page.
    func pageToShow() -> String? {
        lock.withLock {
            guard !detour, let shown = state.shown,
                  FileManager.default.fileExists(atPath: dir(shown).appending(path: "index.html").path) else { return nil }
            return shown
        }
    }

    func setShowing(_ id: String?) {
        lock.withLock { showing = id }
    }

    // The link carries the pairing secret, so only the app's own page takes it.
    func hold(_ link: String) {
        lock.withLock { heldLink = link }
    }

    func takeLink() -> String? {
        lock.withLock {
            guard showing == nil else { return nil }
            defer { heldLink = nil }
            return heldLink
        }
    }

    func dropLink() {
        lock.withLock { heldLink = nil }
    }

    // Moves the whole files of the page id in .fetch into its directory. False when they are not whole.
    private func complete(_ id: String) -> Bool {
        guard whole(fetching(id)) != nil else { return false }
        remove(dir(id))
        guard (try? FileManager.default.moveItem(at: fetching(id), to: dir(id))) != nil else { return false }
        remove(root.appending(path: ".fetch"))
        return true
    }

    // MARK: Disk

    private static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func manifest(in dir: URL) -> Manifest? {
        guard let data = try? Data(contentsOf: dir.appending(path: Self.manifestName)),
              let manifest = try? JSONDecoder().decode(Manifest.self, from: data),
              Self.isId(manifest.id),
              manifest.files.allSatisfy({ Self.isFileName($0.path) }) else { return nil }
        return manifest
    }

    private func holds(_ file: PageFile, in dir: URL) -> Bool {
        guard let data = try? Data(contentsOf: dir.appending(path: file.path)) else { return false }
        return data.count == file.size && Self.sha256(data) == file.sha256
    }

    // The manifest of the page in dir while every file of it is there and whole.
    private func whole(_ dir: URL) -> Manifest? {
        guard let manifest = manifest(in: dir), manifest.id == dir.lastPathComponent else { return nil }
        return manifest.files.allSatisfy({ holds($0, in: dir) }) ? manifest : nil
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(state) else { return }
        try? data.write(to: root.appending(path: "state.json"), options: .atomic)
    }

    private func remove(_ url: URL) { try? FileManager.default.removeItem(at: url) }

    // Removes every page the state does not name, and what a fetch left that no start of this app will use.
    private func prune() {
        let keep: Set<String> = Set([state.shown, state.before, state.ready].compactMap { $0 })
        for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] {
            if name == "state.json" || name == ".fetch" || keep.contains(name) { continue }
            remove(root.appending(path: name))
        }
    }

    // MARK: Which pico

    // Pages belong to the pico they came from. After a pairing with another pico, or with none, no page of
    // the old one stays. Only a pairing that is known to be another one, or known to be absent, removes pages:
    // a read that failed says nothing, and answers false.
    @discardableResult
    func belong(to identity: Identity) -> Bool {
        lock.withLock {
            let pico: String?
            switch identity {
            case .unknown: return false
            case .none: pico = nil
            case .pico(let name): pico = name
            }
            guard state.pico != pico else { return true }
            detour = false
            state = State(pico: pico)
            for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] {
                remove(root.appending(path: name))
            }
            save()
            return true
        }
    }

    private func known(_ identity: Identity) throws {
        guard belong(to: identity) else { throw PageProblem("the phone could not read which pico it is paired with") }
    }

    // MARK: Start

    // The page the web view loads when the app starts, or nil for the page the app came with. A page that
    // ended the app while it started in front, or whose files are not whole, is not shown. A page that is
    // ready goes on trial now, since nothing on the shown page has been touched yet.
    func shownAtStart(_ identity: Identity) -> String? {
        lock.withLock {
            guard belong(to: identity) else { return nil }
            if let trying = state.trying, trying.inFront {
                refuse(trying.id, "the app ended while this page started")
            }
            while let shown = state.shown, whole(dir(shown)) == nil {
                drop(shown)
            }
            if state.trying == nil, let before = state.before, whole(dir(before)) == nil { state.before = nil }
            // The pages the state does not name go before a page moves in, so a kill leaves at most two whole.
            save()
            prune()
            // A kill between naming the ready page and moving its files in leaves the files in .fetch.
            if let ready = state.ready, whole(dir(ready)) == nil, !complete(ready) { state.ready = nil }
            if let ready = state.ready { trial(ready) }
            save()
            prune()
            return state.shown
        }
    }

    // MARK: Fetch

    func status() -> String {
        lock.withLock {
            let refused: Any = state.refused.map { ["id": $0.id, "reason": $0.reason] } ?? NSNull()
            let shown: Any = state.shown ?? NSNull()
            let ready: Any = state.ready ?? NSNull()
            let json: [String: Any] = ["shown": shown, "ready": ready, "refused": refused, "detour": detour]
            let data = (try? JSONSerialization.data(withJSONObject: json)) ?? Data("{}".utf8)
            return String(decoding: data, as: UTF8.self)
        }
    }

    // Starts or resumes keeping the page of manifest, and answers the paths of its files not held yet. A file is
    // held when the page being fetched, a fetch that was cut, or a kept page has one with the same bytes.
    func begin(_ manifest: Manifest, _ identity: Identity) throws -> [String] {
        try lock.withLock {
            try known(identity)
            guard Self.isId(manifest.id) else { throw PageProblem("the page id is not one pico gives") }
            guard manifest.files.allSatisfy({ Self.isFileName($0.path) }),
                  Set(manifest.files.map(\.path)).count == manifest.files.count,
                  manifest.files.contains(where: { $0.path == "index.html" }) else {
                throw PageProblem("the page lists files the app does not accept")
            }
            if whole(dir(manifest.id)) != nil { return [] }
            let fm = FileManager.default
            let fetches = root.appending(path: ".fetch")
            let into = fetching(manifest.id)
            try fm.createDirectory(at: into, withIntermediateDirectories: true)
            try JSONEncoder().encode(manifest).write(to: into.appending(path: Self.manifestName), options: .atomic)
            // Held files by their bytes, from the kept pages and the cut fetches of other pages.
            var held: [String: URL] = [:]
            let others = ((try? fm.contentsOfDirectory(atPath: fetches.path)) ?? []).filter { $0 != manifest.id }
                .map { fetches.appending(path: $0) }
            let pages = ((try? fm.contentsOfDirectory(atPath: root.path)) ?? []).filter(Self.isId)
                .map { dir($0) }
            for candidate in others + pages {
                guard let other = self.manifest(in: candidate) else { continue }
                for file in other.files where holds(file, in: candidate) {
                    held["\(file.sha256):\(file.size)"] = candidate.appending(path: file.path)
                }
            }
            var missing: [String] = []
            for file in manifest.files {
                let target = into.appending(path: file.path)
                if holds(file, in: into) {
                    held["\(file.sha256):\(file.size)"] = target
                    continue
                }
                remove(target)
                if let from = held["\(file.sha256):\(file.size)"] {
                    try? fm.copyItem(at: from, to: target)
                    if holds(file, in: into) { continue }
                    remove(target)
                }
                missing.append(file.path)
            }
            for other in others { remove(other) }
            return missing
        }
    }

    // Keeps one file of the page id that begin started, once its size and sha256 are the listed ones.
    func put(id: String, path: String, base64: String) throws {
        try lock.withLock {
            guard Self.isId(id), let manifest = manifest(in: fetching(id)) else {
                throw PageProblem("the page \(id) is not being fetched")
            }
            guard let listed = manifest.files.first(where: { $0.path == path }) else {
                throw PageProblem("the page lists no file \(path)")
            }
            guard let data = Data(base64Encoded: base64) else {
                throw PageProblem("\(path) did not arrive as base64")
            }
            guard data.count == listed.size else {
                throw PageProblem("\(path) did not arrive whole")
            }
            guard Self.sha256(data) == listed.sha256 else {
                throw PageProblem("\(path) did not arrive whole")
            }
            try data.write(to: fetching(id).appending(path: path), options: .atomic)
        }
    }

    // Makes the page id a whole page that is ready, once every file of it is held. While a page is on trial the
    // files wait where they are, so that the page before and the one on trial are the only whole ones, and the
    // answer is false: ask again.
    func finish(id: String, _ identity: Identity) throws -> Bool {
        try lock.withLock {
            try known(identity)
            guard Self.isId(id) else { throw PageProblem("the page id is not one pico gives") }
            if id == state.shown { return true }
            let kept = whole(dir(id)) != nil
            if !kept {
                guard whole(fetching(id)) != nil else { throw PageProblem("the page \(id) is missing files") }
            }
            if state.trying != nil, !(kept && state.ready == id) { return false }
            // The state names the page before its files move in, and the page before the shown one goes first, so that
            // a kill anywhere leaves at most two whole pages and a start that finishes the move.
            if state.before == id || !kept { state.before = nil }
            state.ready = id
            save()
            prune()
            if !kept, !complete(id) { throw PageProblem("the page \(id) could not be kept") }
            return true
        }
    }

    // MARK: Trial

    private func trial(_ id: String) {
        state.before = state.trying == nil && state.shown != nil ? state.shown : state.before
        state.shown = id
        state.ready = nil
        state.trying = Trying(id: id, inFront: appFront && !detour)
    }

    // The page that is ready goes on trial while the one shown now becomes the one before it.
    func use(_ id: String, inFront: Bool) throws {
        try lock.withLock {
            guard id == state.ready, whole(dir(id)) != nil else {
                throw PageProblem("the page \(id) is not ready on this phone")
            }
            appFront = inFront
            trial(id)
            save()
            prune()
        }
    }

    func started() {
        lock.withLock {
            guard let trying = state.trying, trying.id == state.shown else { return }
            state.trying = nil
            // Another page that works ends the refusal of the one before it.
            state.refused = nil
            save()
            prune()
        }
    }

    func isTrying() -> Bool { lock.withLock { state.trying != nil } }

    // The app came to the front or left it, or opened or closed its own page for pairing.
    private func sync() {
        guard var trying = state.trying, trying.inFront != (appFront && !detour) else { return }
        trying.inFront = appFront && !detour
        state.trying = trying
        save()
    }

    func front(_ inFront: Bool) {
        lock.withLock {
            appFront = inFront
            sync()
        }
    }

    // What pico runs with now. A refusal of another page ends, and so does a ready page that is not this one.
    func offered(_ id: String) {
        lock.withLock {
            var changed = false
            if let refused = state.refused, refused.id != id {
                state.refused = nil
                changed = true
            }
            if let ready = state.ready, ready != id {
                state.ready = nil
                changed = true
            }
            guard changed else { return }
            save()
            prune()
        }
    }

    // Stops showing the page id, because its files are not whole.
    private func drop(_ id: String) {
        guard state.shown == id else { return }
        state.shown = state.before
        state.before = nil
        state.trying = nil
    }

    // Stops showing the page id, and shows the one before it, or the app's own page. The page stays refused
    // until pico offers another page.
    @discardableResult
    func refuse(_ id: String, _ reason: String) -> Bool {
        lock.withLock {
            guard state.shown == id else { return false }
            state.refused = Refused(id: id, reason: reason)
            state.shown = state.before
            state.before = nil
            state.trying = nil
            save()
            prune()
            return true
        }
    }

    // The page ended the app's web view process or its start, and was on trial in front.
    func shownStopped(_ reason: String) -> Bool {
        lock.withLock {
            guard let trying = state.trying, trying.inFront else { return false }
            return refuse(trying.id, reason)
        }
    }

    // The page the web view shows cannot run: the one on trial, or after it started, one whose updater or swap
    // died. A failure of the app's own page says nothing about the stored one under it.
    func failed(_ reason: String) -> Bool {
        lock.withLock {
            guard let shown = state.shown, showing == shown else { return false }
            return refuse(shown, reason)
        }
    }

    // MARK: Pairing detour

    func setDetour(_ on: Bool) {
        lock.withLock {
            detour = on
            sync()
        }
    }
}
