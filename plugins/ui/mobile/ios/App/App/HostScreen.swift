import Capacitor
import SwiftUI
import UIKit
import WebKit

public struct HostScreenView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> HostScreen { HostScreen() }

    public func updateUIViewController(_ controller: HostScreen, context: Context) {}
}

// Which host shows: one web view for each host that is alive, at most three, with the app's own page above them. The
// app's own page is the Hosts screen, and the start screen when the phone has no host. It is the only page that sees the
// list, a pairing link or the camera.
public final class HostScreen: UIViewController {
    nonisolated(unsafe) static weak var current: HostScreen?
    // A link that opened the app, kept until the app's own page takes it.
    nonisolated(unsafe) static var heldLink: String?
    static let homeFile = URL.libraryDirectory.appending(path: "pico-home.json")
    static let maxAlive = 3
    // How long a removed host can come back.
    static let undoSeconds = 6.0

    let store = HostStore(KeychainStorage())
    // The home that bun run mobile started, which keeps the app on it and is never in the list.
    private let homeId: String?
    // One web view for each host, and never two for one host: a view that is going away stays here until it is gone.
    private var views: [String: HostViewController] = [:]
    private var retiring: Set<String> = []
    // The hosts that are alive, the one shown last at the end.
    private var recent: [String] = []
    private var appPage: AppPageViewController?
    private(set) var appPageOpen = false
    // The host that should show has no web view yet, because three are alive: the app's own page stays in front until the
    // one that gives way has written what it keeps and is gone, which is at most the limit of HostViewController.
    private var waiting = false
    private var pending: (removed: Removed, finish: DispatchWorkItem)?
    private var background = UIBackgroundTaskIdentifier.invalid

    init() {
        homeId = Self.readHomeId()
        super.init(nibName: nil, bundle: nil)
        Self.current = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    public override func viewDidLoad() {
        super.viewDidLoad()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(resigned), name: UIApplication.willResignActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(became), name: UIApplication.didBecomeActiveNotification, object: nil)
        sweep()
        if Self.heldLink != nil { appPageOpen = true }
        refresh()
    }

    // MARK: What shows

    private static func readHomeId() -> String? {
        guard let text = try? String(contentsOf: homeFile, encoding: .utf8) else { return nil }
        let dir = (try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any])?["serverDir"] as? String
        return HostPaths.homeId(serverDir: dir ?? "")
    }

    // Everything below that is not static runs on the main queue.
    var isHome: Bool { homeId != nil }

    // The host that shows under the app's own page: the home, else the current host of the list.
    private var target: String? {
        homeId ?? store.list?.current
    }

    var appPageVisible: Bool { appPageOpen || target == nil || waiting }

    var pendingName: String? { pending?.removed.host.name }

    func isShown(_ host: HostViewController) -> Bool {
        host.hostId == target && !appPageVisible
    }

    // The host is in front when the app is active, it shows, and the app's own page is closed.
    func isFront(_ host: HostViewController) -> Bool {
        UIApplication.shared.applicationState == .active && isShown(host)
    }

    private func embed(_ controller: UIViewController) {
        addChild(controller)
        controller.view.frame = view.bounds
        controller.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(controller.view)
        controller.didMove(toParent: self)
    }

    // The web view of a host, made when it has none and there is room for it: the one that gives way is gone before the new
    // one is made, since two pages on one data store lock each other out of its database. Answers nil, and waits, when
    // there is no room yet.
    private func hostView(_ id: String) -> HostViewController? {
        if let alive = views[id] { return alive }
        let token: String?
        if id == homeId {
            token = nil
        } else if let pairing = store.list?.hosts.first(where: { $0.hostId == id })?.pairing {
            token = PairingText(pairing)?.token
        } else {
            return nil
        }
        guard views.count < Self.maxAlive else {
            waiting = true
            makeRoom()
            return nil
        }
        let made = HostViewController(screen: self, hostId: id, isHome: id == homeId, token: token)
        views[id] = made
        embed(made)
        return made
    }

    // Shows what the list and the app's own page say, and tells every host whether it is in front.
    func refresh() {
        dispatchPrecondition(condition: .onQueue(.main))
        waiting = false
        let shown = target.flatMap(hostView)
        let before = recent.last
        if let shown, !retiring.contains(shown.hostId) {
            recent.removeAll { $0 == shown.hostId }
            recent.append(shown.hostId)
        }
        if let shown { view.bringSubviewToFront(shown.view) }
        for (id, host) in views {
            host.view.isHidden = id != shown?.hostId
            if id != shown?.hostId { _ = host.webView?.resignFirstResponder() }
        }
        if let before, before != shown?.hostId { views[before]?.ask() }
        if appPageVisible {
            let page = appPage ?? makeAppPage()
            if page.view.isHidden { page.opened() }
            page.view.isHidden = false
            view.bringSubviewToFront(page.view)
            _ = page.webView?.becomeFirstResponder()
        } else {
            appPage?.view.isHidden = true
            _ = shown?.webView?.becomeFirstResponder()
        }
        for host in views.values { host.setFront(isFront(host)) }
        setNeedsStatusBarAppearanceUpdate()
        appPage?.listChanged()
    }

    private func makeAppPage() -> AppPageViewController {
        let page = AppPageViewController(screen: self)
        appPage = page
        embed(page)
        return page
    }

    // The host shown least lately gives way, unless one is going already. It was asked to write when it was hidden.
    private func makeRoom() {
        guard retiring.isEmpty else { return }
        let others = views.keys.filter { $0 != target }
        if let id = recent.first(where: { others.contains($0) }) ?? others.first { retire(id) }
    }

    // Takes a host's web view down once its page has written what it keeps, and shows again then: the host gets no new
    // web view before this one is gone, since two pages on one data store lock each other out of its database.
    private func retire(_ id: String) {
        guard let host = views[id], retiring.insert(id).inserted else { return }
        recent.removeAll { $0 == id }
        host.whenWritten { [weak self, host] in
            host.close()
            guard let self else { return }
            if views[id] === host { views[id] = nil }
            retiring.remove(id)
            // After this closure, which holds the host, has ended: the next web view is made when the last one is freed.
            DispatchQueue.main.async { [weak self] in self?.refresh() }
        }
    }

    public override var childForStatusBarStyle: UIViewController? {
        appPageVisible ? appPage : target.flatMap { views[$0] }
    }

    public override var childForStatusBarHidden: UIViewController? { childForStatusBarStyle }

    func openAppPage() {
        appPageOpen = true
        refresh()
    }

    func closeAppPage() {
        guard target != nil else { return }
        appPageOpen = false
        refresh()
    }

    // MARK: The list. Each change is written to the keychain first and throws when that fails, with nothing changed.

    // Adds the host that a pairing is for, and shows it. A host that is there already starts again on its new pairing.
    func add(pairing: String) throws {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !isHome else { throw HostProblem.unknown }
        let host = try store.change { try $0.add(pairing: pairing) }
        // A host that pairs again while its removal can still be undone is the same host, and keeps what it has.
        if pending?.removed.host.hostId == host.hostId {
            pending?.finish.cancel()
            pending = nil
        }
        appPageOpen = false
        retire(host.hostId)
        refresh()
    }

    func rename(_ id: String, to name: String) throws {
        dispatchPrecondition(condition: .onQueue(.main))
        try store.change { try $0.rename(id, to: name) }
        refresh()
    }

    func show(_ id: String) throws {
        dispatchPrecondition(condition: .onQueue(.main))
        try store.change { try $0.show(id) }
        appPageOpen = false
        refresh()
    }

    // The list changes first, in one write. The files and the data store of the host go when the notice has run, or at
    // the next start. The notice ends by a timer of the app, not of any page.
    func remove(_ id: String) throws -> String {
        dispatchPrecondition(condition: .onQueue(.main))
        let removed = try store.change { try $0.remove(id) }
        finishRemoval()
        hold(removed)
        retire(id)
        refresh()
        return removed.host.name
    }

    private func hold(_ removed: Removed) {
        let finish = DispatchWorkItem { [weak self] in self?.finishRemoval() }
        pending = (removed, finish)
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.undoSeconds, execute: finish)
    }

    // Puts the removed host back. When the list cannot be written the host stays removed, its data stays, and the notice
    // runs again so that Undo can be pressed again.
    func restore() throws {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let (removed, finish) = pending else { return }
        finish.cancel()
        pending = nil
        do {
            try store.change { $0.restore(removed) }
        } catch {
            hold(removed)
            refresh()
            throw error
        }
        refresh()
    }

    private func finishRemoval() {
        guard let (removed, finish) = pending else { return }
        finish.cancel()
        pending = nil
        purge(removed.host.hostId)
        appPage?.listChanged()
    }

    func readAgain() {
        dispatchPrecondition(condition: .onQueue(.main))
        store.reload()
        sweep()
        refresh()
    }

    func startOver() throws {
        dispatchPrecondition(condition: .onQueue(.main))
        try store.startOver()
        sweep()
        refresh()
    }

    // MARK: Files

    // Whether the list, a removal that can be undone, or the app itself holds a host's folder and data store.
    // A list that could not be read says nothing, so everything stays.
    private func holds(_ id: String) -> Bool {
        guard let list = store.list else { return true }
        return id == homeId || list.hosts.contains { $0.hostId == id } || pending?.removed.host.hostId == id
    }

    // Whether the app keeps a data store: of a host that the list, the home or a removal that can be undone names, or its own.
    private func holdsStore(_ id: UUID) -> Bool {
        guard let list = store.list else { return true }
        let hosts = list.hosts.map(\.hostId) + [homeId, pending?.removed.host.hostId].compactMap { $0 }
        return id == AppPageViewController.dataStore || hosts.contains { HostPaths.dataStore($0) == id }
    }

    // Removes what a host left on the phone: its pages, and its web data, which cannot go while a web view uses it, so it
    // is tried again until it does, and at the latest the next start does it. Whoever holds the host by then, a pairing
    // made in the meantime for one, keeps it.
    private func purge(_ id: String) {
        guard !holds(id) else { return }
        try? FileManager.default.removeItem(at: HostPaths.dir(id))
        removeData(of: HostPaths.dataStore(id), unless: { [weak self] in self?.holds(id) ?? true }, tries: 10)
    }

    private func removeData(of store: UUID, unless held: @escaping @MainActor () -> Bool, tries: Int) {
        Task { @MainActor [weak self] in
            guard !held() else { return }
            do {
                try await WKWebsiteDataStore.remove(forIdentifier: store)
            } catch where tries > 1 {
                try? await Task.sleep(for: .seconds(1))
                self?.removeData(of: store, unless: held, tries: tries - 1)
            } catch {}
        }
    }

    // Removes every folder and data store that no host in a list that was read owns. A list that could not be read removes
    // nothing. What is owned is asked again right before each removal.
    private func sweep() {
        guard store.list != nil else { return }
        for name in (try? FileManager.default.contentsOfDirectory(atPath: HostPaths.root.path)) ?? []
        where !holds(name) {
            try? FileManager.default.removeItem(at: HostPaths.root.appending(path: name))
        }
        // WebKit crashes when this runs before a web view has started its network process.
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(2))
            for id in await WKWebsiteDataStore.allDataStoreIdentifiers {
                self?.removeUnowned(id)
            }
        }
    }

    private func removeUnowned(_ id: UUID) {
        guard !holdsStore(id) else { return }
        removeData(of: id, unless: { [weak self] in self?.holdsStore(id) ?? true }, tries: 10)
    }

    // MARK: Links and the app leaving the front

    static func open(link: String) {
        heldLink = link
        guard let screen = current else { return }
        DispatchQueue.main.async {
            screen.appPageOpen = true
            screen.refresh()
            screen.appPage?.linkArrived()
        }
    }

    @objc private func resigned() {
        for host in views.values { host.pages.front(false) }
        views[target ?? ""]?.ask()
        // The page may still be handing over, and the app is suspended soon after it leaves the front.
        background = UIApplication.shared.beginBackgroundTask { [self] in endBackground() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [self] in endBackground() }
    }

    @objc private func became() {
        for host in views.values { host.setFront(isFront(host)) }
        endBackground()
        // The keychain is locked until the first unlock after a start, so a list that could not be read may be readable now.
        if case .unreadable = store.state { readAgain() }
    }

    private func endBackground() {
        guard background != .invalid else { return }
        UIApplication.shared.endBackgroundTask(background)
        background = .invalid
    }
}

// The app's own page: the start screen and the Hosts screen, in a web view and a data store of its own.
public final class AppPageViewController: CAPBridgeViewController {
    static let dataStore = HostPaths.dataStore("app page")
    private unowned let screen: HostScreen
    private weak var plugin: HostsPlugin?

    init(screen: HostScreen) {
        self.screen = screen
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    public override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        descriptor.appLocation = descriptor.appLocation.appending(path: "app")
        return descriptor
    }

    public override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        GuardedConfiguration(like: super.webViewConfiguration(for: instanceConfiguration), dataStore: Self.dataStore)
    }

    public override func capacitorDidLoad() {
        let plugin = HostsPlugin(screen: screen)
        self.plugin = plugin
        bridge?.registerPluginInstance(plugin)
        bridge?.registerPluginInstance(NoWebViewPlugin())
        gateCalls(of: self, to: plugin.jsName)
    }

    public override func updateAppLocationIfNeeded() {}

    public override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        ShellWebView(frame: frame, configuration: configuration)
    }

    func listChanged() { plugin?.notifyListeners("changed", data: [:]) }
    func linkArrived() { plugin?.notifyListeners("link", data: [:]) }
    func opened() { plugin?.notifyListeners("opened", data: [:]) }
}
