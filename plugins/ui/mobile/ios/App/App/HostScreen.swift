import Capacitor
import SwiftUI
import UIKit
import WebKit

public struct HostScreenView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> HostScreen { HostScreen() }

    public func updateUIViewController(_ controller: HostScreen, context: Context) {}
}

// Which host shows: one web view for each host that is alive, at most three, with the app's own page above them. The
// app's own page is the Hosts screen, and the start screen when the phone has no host, and it is the bar and the sheet of
// hosts: it covers the screen, see-through, and takes the touches inside the bar only, so that every other touch is the
// host's page's. It is the only page that sees the list, a pairing link or the camera.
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
    // What the app's own page is: the bar over a host's page, the bar with the sheet of hosts risen over it, a screen, or the
    // form that adds a host, which opened over the bar or the sheet and closes back to the bar. One value, so that it is never
    // a screen and a sheet at once. A swipe ends whenever it stops being the bar.
    enum Cover { case bar, sheet, screen, form }
    private(set) var cover = Cover.bar
    var appPageOpen: Bool { cover == .screen || cover == .form }
    var sheetOpen: Bool { cover == .sheet }
    private var keyboard = false
    // Whether the app has gone to the background. Pulling down Control Centre or an alert does not count: the count connections
    // of the app's own page stay open then.
    private var inBackground = false
    // How many sessions wait on each host that is connected, as the app's own page counts them.
    private var waiting: [String: Int] = [:]
    // A tap on a badge, or on a row of "Needs you", that waits for the host's page: at most one, for a page that asked to hear it.
    private struct OpenRequest {
        let id = UUID()
        let hostId: String
        let session: String
    }
    private var openRequest: OpenRequest?
    private static let openPatience = 20.0
    // Whether the app's own page was a screen at the last refresh, which it is told when it becomes one.
    private var screenWas = false
    private var laidOut = CGSize.zero
    // What the app's own page drew of each host's icon, for the placeholders.
    private var marks: [String: [UIImage]] = [:]
    // A host's icon and name on an empty page: for the host that should show when its web view is not there yet, since three
    // are alive and the one that gives way has to write what it keeps and be gone first, and for the two sides of a swipe.
    private let waitingPlaceholder = HostPlaceholder()
    private let sidePlaceholders = [HostPlaceholder(), HostPlaceholder()]
    private var drag: Drag?
    private var swipe: UIPanGestureRecognizer?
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
        center.addObserver(self, selector: #selector(wentToBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(cameToFront), name: UIApplication.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardShown), name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(keyboardGone), name: UIResponder.keyboardWillHideNotification, object: nil)
        view.backgroundColor = .systemBackground
        for placeholder in [waitingPlaceholder] + sidePlaceholders { view.addSubview(placeholder) }
        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned))
        pan.maximumNumberOfTouches = 1
        pan.delegate = self
        view.addGestureRecognizer(pan)
        swipe = pan
        sweep()
        if Self.heldLink != nil { cover = .form }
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

    // The app's own page covers the screen: it is the Hosts screen or the start screen, or the sheet is open over the bar.
    var appPageVisible: Bool { appPageOpen || target == nil || sheetOpen }

    // The app's own page is the bar over a host's page, and not a screen.
    var pageIsBar: Bool { homeId == nil && !appPageOpen && target != nil && store.list?.hosts.isEmpty == false }

    func name(of id: String) -> String? {
        store.list?.hosts.first { $0.hostId == id }?.name
    }

    // The bar shows over a host's page that is at the bottom of its stack, or has not said where it is, while no keyboard is
    // up. When it does not, it is out of sight and takes no touch, and the page's layer stays for the sheet.
    var barVisible: Bool {
        guard pageIsBar, !keyboard, let target else { return false }
        return liveView(target)?.root.showsBar ?? true
    }

    var pendingName: String? { pending?.removed.host.name }

    func isShown(_ host: HostViewController) -> Bool {
        host.hostId == target && liveView(host.hostId) === host && !appPageVisible
    }

    // The host is in front when the app is active, it shows, and the app's own page is closed.
    func isFront(_ host: HostViewController) -> Bool {
        UIApplication.shared.applicationState == .active && isShown(host)
    }

    private func embed(_ controller: UIViewController) {
        addChild(controller)
        controller.view.frame = view.bounds
        view.addSubview(controller.view)
        controller.didMove(toParent: self)
    }

    // The web view of a host, made when it has none and there is room for it: the one that gives way is gone before the new
    // one is made, since two pages on one data store lock each other out of its database. Answers nil, and waits, when
    // there is no room yet.
    private func hostView(_ id: String) -> HostViewController? {
        if let alive = liveView(id) { return alive }
        // A view that is on its way out is not the host's: its page waits for the new one.
        if views[id] != nil { return nil }
        let token: String?
        if id == homeId {
            token = nil
        } else if let pairing = store.list?.hosts.first(where: { $0.hostId == id })?.pairing {
            token = PairingText(pairing)?.token
        } else {
            return nil
        }
        guard views.count < Self.maxAlive else {
            makeRoom()
            return nil
        }
        let made = HostViewController(screen: self, hostId: id, isHome: id == homeId, token: token)
        views[id] = made
        embed(made)
        return made
    }

    // The web view that a host has, unless it is on its way out.
    private func liveView(_ id: String) -> HostViewController? {
        retiring.contains(id) ? nil : views[id]
    }

    // Shows what the list and the app's own page say, and tells every host whether it is in front.
    func refresh() {
        dispatchPrecondition(condition: .onQueue(.main))
        if let request = openRequest, appPageOpen || target != request.hostId { openRequest = nil }
        if target == nil, cover == .sheet { cover = .bar }
        if let drag, cover != .bar || drag.ids.map(Optional.some) != hostIds || drag.ids[drag.landing ?? drag.index] != target {
            clearDrag()
        }
        // A swipe has the pages: they are put where the host that shows belongs when it has settled.
        if drag != nil {
            for host in views.values { host.setFront(isFront(host)) }
            appPage?.listChanged()
            return
        }
        let shown = target.flatMap(hostView)
        let before = recent.last
        if let shown {
            recent.removeAll { $0 == shown.hostId }
            recent.append(shown.hostId)
        }
        if let shown { view.bringSubviewToFront(shown.view) }
        let stands = standsOver(shown: shown)
        for (id, host) in views {
            host.view.isHidden = id != shown?.hostId
            host.view.accessibilityElementsHidden = appPageVisible || (stands && id == shown?.hostId)
            if id != shown?.hostId { _ = host.webView?.resignFirstResponder() }
        }
        if let before, before != shown?.hostId { views[before]?.ask() }
        if stands, let target {
            show(placeholder: waitingPlaceholder, for: target)
            waitingPlaceholder.reveal()
        } else {
            let fades = waitingPlaceholder.host == target && !coversHost && !UIAccessibility.isReduceMotionEnabled
            waitingPlaceholder.dismiss(fade: fades)
        }
        if !waitingPlaceholder.isHidden { view.bringSubviewToFront(waitingPlaceholder) }
        let screen = appPageOpen || target == nil
        defer { screenWas = screen }
        if appPageVisible || pageIsBar {
            let page = appPage ?? makeAppPage()
            if screen && !screenWas { page.opened() }
            page.view.isHidden = false
            view.bringSubviewToFront(page.view)
            if appPageVisible { _ = page.webView?.becomeFirstResponder() }
        } else {
            appPage?.view.isHidden = true
        }
        if !appPageVisible { _ = shown?.webView?.becomeFirstResponder() }
        applyLayout()
        for host in views.values { host.setFront(isFront(host)) }
        for host in views.values { host.tellName() }
        setNeedsStatusBarAppearanceUpdate()
        appPage?.listChanged()
    }

    // The app's own page is a screen, so that no host shows under it.
    private var coversHost: Bool { appPageOpen || target == nil }

    // The host's icon and name stand over the host that shows while its web view is not there, and while its page has said
    // nothing. A host with no name in the list, the home of bun run mobile, has none.
    private func standsOver(shown: HostViewController?) -> Bool {
        guard !coversHost, let target else { return false }
        guard let shown else { return true }
        return shown.covered && name(of: target) != nil
    }

    private var hostIds: [String?] { (store.list?.hosts.map(\.hostId) ?? []).map(Optional.some) }

    private func show(placeholder: HostPlaceholder, for id: String) {
        placeholder.host = id
        placeholder.show(name: name(of: id) ?? "", mark: marks[id])
    }

    // MARK: Where things stand. A host's page always has the whole screen. The bar floats over its bottom, and the page keeps
    // that part clear itself, by what it says with atRoot.

    private static let barHeight: CGFloat = 60

    // Where the bar is, which the page of the bar draws with the same numbers (src/app/bar-geometry.ts).
    private var barRect: CGRect {
        let bounds = view.bounds
        let insets = view.safeAreaInsets
        let left = max(12, insets.left)
        let right = max(12, insets.right)
        let bottom = max(insets.bottom - 7, 12)
        return CGRect(x: left, y: bounds.height - bottom - Self.barHeight, width: bounds.width - left - right, height: Self.barHeight)
    }

    // Whether a touch at a point of the screen is the app's own page's: all of them when it is a screen or the sheet is open,
    // and inside the bar when only the bar shows.
    func takesTouch(at point: CGPoint) -> Bool {
        appPageVisible || (barVisible && barRect.contains(point))
    }

    func applyLayout() {
        let frame = view.bounds
        for host in views.values where host.view.transform.isIdentity { host.view.frame = frame }
        for placeholder in [waitingPlaceholder] + sidePlaceholders where placeholder.transform.isIdentity {
            placeholder.frame = frame
        }
        guard let page = appPage else { return }
        page.view.frame = frame
        page.webView?.scrollView.isScrollEnabled = appPageOpen || target == nil
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        // A rotation, or any other change of the screen's size, ends a swipe: the pages it moves have another size now.
        if view.bounds.size != laidOut { endSwipe() }
        laidOut = view.bounds.size
        applyLayout()
    }

    // MARK: The bar and the sheet, which the app's own page draws over the host's page.

    func setSheet(_ open: Bool) {
        guard open != sheetOpen, !appPageOpen, target != nil else { return }
        cover = open ? .sheet : .bar
        refresh()
    }

    func remember(marks: [String: [UIImage]]) {
        self.marks = marks
        for placeholder in [waitingPlaceholder] + sidePlaceholders where !placeholder.isHidden {
            if let id = placeholder.host { show(placeholder: placeholder, for: id) }
        }
    }

    @objc private func keyboardShown() {
        keyboard = true
        refresh()
    }

    @objc private func keyboardGone() {
        keyboard = false
        refresh()
    }

    // MARK: A swipe along the bar. The two pages follow the finger, moved here and not by the page that draws the bar, so no
    // movement of the finger crosses the bridge. A host with no web view alive is a placeholder: the swipe makes none, so
    // that no more than three are alive.

    private struct Drag {
        // A drag that was ended or cancelled has another serial than the one that is current, so a late completion is no-op.
        let serial = UUID()
        let ids: [String]
        let index: Int
        // The host the swipe lands on, once the finger has let go and the list says so, while the pages settle there.
        var landing: Int?
    }

    private func page(_ id: String, at x: CGFloat) {
        let move = CGAffineTransform(translationX: x, y: 0)
        liveView(id)?.view.transform = move
        for placeholder in [waitingPlaceholder] + sidePlaceholders where placeholder.host == id && !placeholder.isHidden {
            placeholder.transform = move
        }
    }

    private func beginDrag() {
        guard case .ready(let list) = store.state, list.hosts.count > 1,
              let index = list.hosts.firstIndex(where: { $0.hostId == target }) else { return }
        let ids = list.hosts.map(\.hostId)
        drag = Drag(ids: ids, index: index)
        for (side, step) in zip(sidePlaceholders, [-1, 1]) {
            side.host = nil
            side.isHidden = true
            guard ids.indices.contains(index + step) else { continue }
            let id = ids[index + step]
            let host = liveView(id)
            host?.view.isHidden = false
            if host == nil || (host?.covered == true && name(of: id) != nil) {
                side.host = id
                show(placeholder: side, for: id)
                side.reveal()
                view.bringSubviewToFront(side)
            }
        }
        if let page = appPage { view.bringSubviewToFront(page.view) }
        move(to: 0)
    }

    // Puts the pages where a finger that has moved dx points puts them.
    private func move(to dx: CGFloat) {
        guard let drag else { return }
        let width = view.bounds.width
        let offset = CGFloat(Swipe.offset(Double(dx), index: drag.index, count: drag.ids.count))
        page(drag.ids[drag.index], at: offset)
        if drag.index > 0 { page(drag.ids[drag.index - 1], at: offset - width) }
        if drag.index + 1 < drag.ids.count { page(drag.ids[drag.index + 1], at: offset + width) }
    }

    // A swipe that settled ended by itself, and its finger has gone. Any other end may leave a finger on the screen, which the
    // gesture must not go on with.
    private func clearDrag(settled: Bool = false) {
        for host in views.values {
            host.view.layer.removeAllAnimations()
            host.view.transform = .identity
        }
        waitingPlaceholder.layer.removeAllAnimations()
        waitingPlaceholder.transform = .identity
        for side in sidePlaceholders {
            side.layer.removeAllAnimations()
            side.transform = .identity
            side.isHidden = true
            side.host = nil
        }
        drag = nil
        if !settled {
            swipe?.isEnabled = false
            swipe?.isEnabled = true
        }
    }

    // Every end of a swipe but the refresh's own: the pages go back where they were at once, and what shows is what the list
    // says, which the swipe may have kept from showing. The swipe is over, whatever the finger does next.
    private func endSwipe(settled: Bool = false) {
        guard drag != nil else { return }
        clearDrag(settled: settled)
        refresh()
    }

    // The list is written when the finger lets go, and the bar says so at once while the pages settle. A change that the
    // keychain refuses settles them back where they were.
    private func endDrag(dx: CGFloat, velocity: CGFloat) {
        guard let started = drag else { return }
        let width = view.bounds.width
        var land = Swipe.landing(
            dx: Double(dx), velocity: Double(velocity), width: Double(width), index: started.index, count: started.ids.count)
        if land != started.index {
            let id = started.ids[land]
            do { try store.change { try $0.show(id) } } catch {
                tell("Could not open \(name(of: id) ?? "the host")", error.localizedDescription)
                land = started.index
            }
        }
        drag?.landing = land
        let settle = { [self] in
            move(to: CGFloat(started.index - land) * width)
        }
        let finish = { [self] in
            guard drag?.serial == started.serial else { return }
            endSwipe(settled: true)
        }
        if land != started.index { refresh() }
        if UIAccessibility.isReduceMotionEnabled {
            settle()
            finish()
        } else {
            UIView.animate(withDuration: 0.22, delay: 0, options: .curveEaseOut, animations: settle) { _ in finish() }
        }
    }

    @objc private func panned(_ gesture: UIPanGestureRecognizer) {
        let dx = gesture.translation(in: view).x
        switch gesture.state {
        case .began: beginDrag()
        case .changed: move(to: dx)
        case .ended: endDrag(dx: dx, velocity: gesture.velocity(in: view).x)
        case .cancelled, .failed: endSwipe()
        default: break
        }
    }

    // A change that the keychain refused: the old host still shows, and the user is told.
    func tell(_ title: String, _ problem: String) {
        guard presentedViewController == nil else { return }
        let sentence = problem.prefix(1).uppercased() + problem.dropFirst() + (problem.hasSuffix(".") ? "" : ".")
        let alert = UIAlertController(title: title, message: "\(sentence) Nothing changed.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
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
        host.retiring = true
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
        appPageVisible ? appPage : target.flatMap(liveView)
    }

    public override var childForStatusBarHidden: UIViewController? { childForStatusBarStyle }

    func openAppPage() {
        cover = .screen
        refresh()
    }

    // Opens the form that adds a host over the bar or the sheet, which it closes back to. Over the Hosts screen it is part of it.
    func openForm() {
        if cover != .screen { cover = .form }
        refresh()
    }

    func closeForm() {
        guard cover == .form else { return }
        cover = .bar
        refresh()
    }

    func closeAppPage() {
        guard target != nil else { return }
        cover = .bar
        refresh()
    }

    // MARK: Counts

    var isInFront: Bool { !inBackground }

    // The sessions that wait on the other hosts that are connected, which is all that a host's page is told of them.
    func othersNeedYou(_ hostId: String) -> Int {
        waiting.filter { $0.key != hostId }.values.reduce(0, +)
    }

    func setWaiting(_ counts: [String: Int]) {
        guard counts != waiting else { return }
        waiting = counts
        for host in views.values { host.tellName() }
    }

    // What the app's own page needs to dial each host for counts. Only its web view has this.
    func pairings() -> [[String: String]] {
        guard !isHome, let list = store.list else { return [] }
        return list.hosts.map { ["hostId": $0.hostId, "pairing": $0.pairing] }
    }

    // Saves that pico no longer accepts the pairing with this token. A pairing made since stays.
    func unpair(_ id: String, token: String) throws {
        dispatchPrecondition(condition: .onQueue(.main))
        try store.change { $0.unpair(id, token: token) }
        refresh()
    }

    // Switches to the host and keeps the request to open this session on its page. The page takes it with Shell.takeSession:
    // a page that listens is told that there is one, and one that is on its way asks when it starts to listen. A request
    // that the page has not taken is gone when another host or the Hosts screen shows, and after twenty seconds. A page that is
    // there and does not listen (one from before) only shows its host. A switch that the keychain refuses opens nothing.
    func openSession(_ hostId: String, _ session: String) {
        dispatchPrecondition(condition: .onQueue(.main))
        openRequest = nil
        guard store.list?.hosts.contains(where: { $0.hostId == hostId }) == true, !session.isEmpty, session.count <= 200 else { return }
        do { try store.change { try $0.show(hostId) } } catch {
            tell("Could not open \(name(of: hostId) ?? "the host")", error.localizedDescription)
            return
        }
        endSwipe()
        cover = .bar
        let page = liveView(hostId)
        // A page that pico built, does not listen and has spoken is from before. The app's own page that is getting the
        // host's page does not count: the page it gets may listen.
        if let page, !page.listensOpen, page.root != .loading, page.fromPico {
            refresh()
            return
        }
        let request = OpenRequest(hostId: hostId, session: session)
        openRequest = request
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.openPatience) { [weak self] in
            if self?.openRequest?.id == request.id { self?.openRequest = nil }
        }
        if page?.listensOpen == true { page?.announceOpen() }
        refresh()
    }

    // A host's page takes the request to open a session, once. Nothing when the request is over: another host shows, the
    // Hosts screen or the form is open, twenty seconds have passed, or it was taken.
    func takeOpen(for hostId: String) -> String? {
        guard let request = openRequest, request.hostId == hostId, target == hostId, !appPageOpen else { return nil }
        openRequest = nil
        return request.session
    }

    // The request that waits for this host's page is over: it started or spoke without asking to hear it, it was replaced by
    // another page, or the host is gone.
    func dropOpen(for hostId: String) {
        if openRequest?.hostId == hostId { openRequest = nil }
    }

    @objc private func wentToBackground() {
        inBackground = true
        appPage?.listChanged()
    }

    @objc private func cameToFront() {
        inBackground = false
        appPage?.listChanged()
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
        cover = .bar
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
        cover = .bar
        refresh()
    }

    // The list changes first, in one write. The files and the data store of the host go when the notice has run, or at
    // the next start. The notice ends by a timer of the app, not of any page.
    func remove(_ id: String) throws -> String {
        dispatchPrecondition(condition: .onQueue(.main))
        let removed = try store.change { try $0.remove(id) }
        dropOpen(for: id)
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
            screen.openForm()
            screen.appPage?.linkArrived()
        }
    }

    @objc private func resigned() {
        endSwipe()
        for host in views.values { host.pages.front(false) }
        target.flatMap(liveView)?.ask()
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
        // The page lies over the host's page and shows it through. Capacitor makes its web view opaque when the bridge loads, so
        // this comes after.
        for view in [webView, webView?.scrollView].compactMap({ $0 as UIView? }) {
            view.backgroundColor = .clear
            view.isOpaque = false
        }
        view.backgroundColor = .clear
    }

    public override func updateAppLocationIfNeeded() {}

    public override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        let view = ShellWebView(frame: frame, configuration: configuration)
        view.takes = { [weak screen] point in screen?.takesTouch(at: point) ?? true }
        view.escaped = { [weak screen] in
            guard let screen, screen.sheetOpen else { return false }
            screen.setSheet(false)
            return true
        }
        return view
    }

    func listChanged() { plugin?.notifyListeners("changed", data: [:]) }
    func linkArrived() { plugin?.notifyListeners("link", data: [:]) }
    func opened() { plugin?.notifyListeners("opened", data: [:]) }
}

extension HostScreen: UIGestureRecognizerDelegate {
    // A swipe starts on the bar, goes more along it than across, and starts while only the bar shows.
    public func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === swipe, let pan = gesture as? UIPanGestureRecognizer, barVisible, !sheetOpen, drag == nil else {
            return false
        }
        let velocity = pan.velocity(in: view)
        let start = CGPoint(x: pan.location(in: view).x - pan.translation(in: view).x, y: pan.location(in: view).y - pan.translation(in: view).y)
        return abs(velocity.x) > abs(velocity.y) && barRect.contains(start)
    }
}
