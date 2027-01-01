import Foundation

// What a swipe along the bar does, and what the bar shows while a host's page loads. Both are plain values, so the
// store test program drives them from the Mac.
enum Swipe {
    // A swipe that is let go past this share of the width switches, and so does a flick.
    static let share = 0.2
    static let flick = 500.0
    // At the ends of the list the pages follow a quarter of the finger.
    static let resistance = 0.25

    // Where the shown page stands when the finger has moved dx points from where it started.
    static func offset(_ dx: Double, index: Int, count: Int) -> Double {
        let past = (index == 0 && dx > 0) || (index == count - 1 && dx < 0)
        return past ? dx * resistance : dx
    }

    // The place in the list the swipe ends on when the finger lets go at dx with velocity points per second. A swipe to the
    // left goes on to the next host. Anything that does not switch ends where it started.
    static func landing(dx: Double, velocity: Double, width: Double, index: Int, count: Int) -> Int {
        let towards = dx < 0 ? 1 : -1
        let switches = abs(dx) > width * share || (abs(velocity) > flick && (velocity < 0) == (dx < 0) && dx != 0)
        return switches ? min(max(index + towards, 0), count - 1) : index
    }
}

// What the app knows of the page a host's web view shows: whether it is at the bottom of its stack, where the bar shows.
enum PageRoot: Equatable {
    // The page has not said yet: it is loading, or it says nothing. The bar stays so that the user can leave.
    case loading
    case root
    case deep
    // The page started without ever saying where it is, so it is from before the bar and has a Hosts button of its own.
    case legacy

    var showsBar: Bool { self == .loading || self == .root }

    mutating func said(root: Bool) { self = root ? .root : .deep }

    mutating func started() { if self == .loading { self = .legacy } }

    mutating func changed() { self = .loading }
}
