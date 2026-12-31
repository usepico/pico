import Foundation

// The "leaving" events that the app sent a host's page, and the calls that answer them. A page answers each event with
// one showInstalledPage call once it has written what it keeps, and a press on its Hosts button is the same call. A page
// of this version marks which it is; for a page from before, only the count of events without an answer tells the two
// apart: a clock cannot, since a page that iOS suspended answers after the app has stopped waiting.
struct Asks {
    typealias Done = () -> Void

    private var open: [Int] = []
    private var waiting: [(id: Int, until: Int, done: Done)] = []
    private var made = 0
    // Whether the page of this web view has asked to hear "leaving". A page from before that event never does.
    private(set) var listening = false

    var unanswered: Int { open.count }

    mutating func listen() { listening = true }

    // Sends an event for a page that listens, and answers its number; done runs when the page answers it. A page that
    // does not listen has nothing to write, so it answers nil and nothing is waited for.
    mutating func ask(then done: @escaping Done) -> Int? {
        guard listening else { return nil }
        made += 1
        open.append(made)
        waiting.append((made, made, done))
        return made
    }

    // Waits for every event sent so far. Answers nil when none is unanswered, and then nothing is waited for.
    mutating func settled(then done: @escaping Done) -> Int? {
        guard let last = open.last else { return nil }
        made += 1
        waiting.append((made, last, done))
        return made
    }

    // Stops waiting for a number, and answers what it waited with. The event stays unanswered: its late answer must still
    // not count as a press.
    mutating func stopWaiting(_ id: Int) -> Done? {
        guard let at = waiting.firstIndex(where: { $0.id == id }) else { return nil }
        return waiting.remove(at: at).done
    }

    // A call of showInstalledPage. A page that says what the call is sends pressed: true for a press on Hosts, which
    // opens at once and leaves the count alone, and pressed: false for the answer to an event, which never opens. A page
    // that sends nothing is told apart by the count: the oldest event it has not answered is answered, and a call when
    // none is unanswered is a press. What waited for an answered event runs with the answer.
    mutating func call(pressed: Bool?) -> (opens: Bool, released: [Done]) {
        if pressed == true || (pressed == nil && open.isEmpty) { return (true, []) }
        guard !open.isEmpty else { return (false, []) }
        let answered = open.removeFirst()
        let released = waiting.filter { $0.until <= answered }
        waiting.removeAll { $0.until <= answered }
        return (false, released.map(\.done))
    }

    // The web view loads another page, which answers nothing of the one before.
    mutating func pageChanged() -> [Done] {
        let released = waiting.map(\.done)
        open = []
        waiting = []
        listening = false
        return released
    }
}

// What a page may ask of the app through the one message handler that Capacitor's bridge listens on: a call of its own
// plugin. Capacitor's bridge otherwise loads a plugin by the class name that the page sends, and hands other message
// kinds to its call interceptors.
enum CallGate {
    static func allows(_ body: Any, plugin: String) -> Bool {
        guard let message = body as? [String: Any] else { return false }
        return message["type"] as? String == "message" && message["pluginId"] as? String == plugin
    }
}
