import CryptoKit
import Foundation

// The pages the phone fetched from the pico it is paired with. Every state is a file under Library/pages, so the
// app decides what to show from what is on disk and being killed at any point leaves a state that the next start
// reads the same way:
//
//   pages/state.json      which page is shown, the one before it, whether the shown one is on trial, and the
//                         latest one that was refused; replaced as a whole
//   pages/<id>/           a whole page: its files and the manifest it was kept under (.manifest.json). It
//                         appears only by renaming pages/.fetch/<id>, once every file matched its sha256
//   pages/.fetch/<id>/    the files of a page that are held so far
//
// Only the shown page and the one before it are kept, and no page of another pico.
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
        let keep: Set<String> = Set([state.shown, state.before].compactMap { $0 })
        for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] {
            if name == "state.json" || name == ".fetch" || keep.contains(name) { continue }
            remove(root.appending(path: name))
        }
    }

    private func wipe() {
        for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] {
            remove(root.appending(path: name))
        }
        state = State(pico: state.pico)
        save()
    }

    // MARK: Which pico

    // Pages belong to the pico they came from. After a pairing with another pico, or with none, no page of
    // the old one stays.
    func belong(to pico: String?) {
        lock.withLock {
            guard state.pico != pico else { return }
            detour = false
            state = State(pico: pico)
            for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] {
                remove(root.appending(path: name))
            }
            save()
        }
    }

    // MARK: Start

    // The page the web view loads when the app starts, or nil for the page the app came with. A page that
    // ended the app while it started in front, or whose files are not whole, is not shown.
    func shownAtStart(pico: String?) -> String? {
        lock.withLock {
            belong(to: pico)
            if let trying = state.trying, trying.inFront {
                refuse(trying.id, "the app ended while this page started")
            }
            while let shown = state.shown, whole(dir(shown)) == nil {
                drop(shown)
            }
            if state.trying == nil, let before = state.before, whole(dir(before)) == nil {
                state.before = nil
            }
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
            let json: [String: Any] = ["shown": shown, "refused": refused, "detour": detour]
            let data = (try? JSONSerialization.data(withJSONObject: json)) ?? Data("{}".utf8)
            return String(decoding: data, as: UTF8.self)
        }
    }

    // Starts or resumes keeping the page of manifest, and answers the paths of its files not held yet. A file is
    // held when the page being fetched, a fetch that was cut, or a kept page has one with the same bytes.
    func begin(_ manifest: Manifest, pico: String?) throws -> [String] {
        try lock.withLock {
            belong(to: pico)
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
                if holds(file, in: into) { continue }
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
                throw PageProblem("\(path) is \(data.count) bytes, and the page lists \(listed.size)")
            }
            let actual = Self.sha256(data)
            guard actual == listed.sha256 else {
                throw PageProblem("\(path) failed its checksum: wanted sha256 \(listed.sha256) but got \(actual)")
            }
            try data.write(to: fetching(id).appending(path: path), options: .atomic)
        }
    }

    // Makes the page id a whole page, once every file of it is held.
    func finish(id: String, pico: String?) throws {
        try lock.withLock {
            belong(to: pico)
            guard Self.isId(id) else { throw PageProblem("the page id is not one pico gives") }
            if whole(dir(id)) != nil { return }
            guard whole(fetching(id)) != nil else { throw PageProblem("the page \(id) is missing files") }
            remove(dir(id))
            try FileManager.default.moveItem(at: fetching(id), to: dir(id))
            remove(root.appending(path: ".fetch"))
        }
    }

    // MARK: Trial

    // The page the web view should load for id, or nil when it cannot be: id is whole, and goes on trial
    // while the one shown now becomes the one before. pico is the same one the pages belong to.
    func use(_ id: String, inFront: Bool) throws {
        try lock.withLock {
            guard Self.isId(id), whole(dir(id)) != nil else { throw PageProblem("the page \(id) is not whole on this phone") }
            if id == state.shown { return }
            state.before = state.trying == nil ? state.shown : state.before
            state.shown = id
            state.trying = Trying(id: id, inFront: inFront)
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
        }
    }

    func isTrying() -> Bool { lock.withLock { state.trying != nil } }

    func front(_ inFront: Bool) {
        lock.withLock {
            guard var trying = state.trying, trying.inFront != inFront else { return }
            trying.inFront = inFront
            state.trying = trying
            save()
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
    // until another page has started.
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

    func failed(_ reason: String) -> Bool {
        lock.withLock {
            guard let trying = state.trying else { return false }
            return refuse(trying.id, reason)
        }
    }

    // MARK: Pairing detour

    func setDetour(_ on: Bool) {
        lock.withLock { detour = on }
    }
}
