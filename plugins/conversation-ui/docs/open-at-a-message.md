# Open a conversation at a message

A command or a source that opens a conversation at a message returns `conversationAt({ session, seq })`, such as `run: Effect.succeed(conversationAt({ session, seq }))` in a search box item. `align: "start"` puts the row 8 px below the top of the view whatever its height.

## Where it goes

It reveals the session's tab wherever it is open, and opens it as a tab otherwise. It then scrolls the row of that message, the user's or the assistant's, to the middle of the view, or to its top when the row is taller than the view. The scroll is at once, with no animation. The row is marked for 2.2 s.

Only when no user or assistant row lists the seq, because a rows handler left it out, does it take the first other row that lists it, such as a notice. The row goes to the middle as far as the conversation can scroll.

## How long it stays

The row stays where it was put while content around it is drawn. It stops at the first of these:

- another `conversationAt` arrives for the conversation, or "Jump to latest" is pressed;
- the person scrolls the conversation with the wheel, a touch, a press in it, or a scrolling key outside a text field. While the row is still awaited, only a press on the scrollbar counts;
- the person sends a message from its message field. That takes the view to the end like "Jump to latest", and the conversation then behaves as it does without a place.

Typing in a field does not end it.

## Unread reports

While the place waits for its row, and from the moment `at` is given to a tab until its conversation has taken it, the end of the conversation does not count as seen, so nothing is reported to `pico/unread/read` for it. Once the row stands in the view, whether the end is in view decides.

## When the row never comes

A row that is not there within 10 seconds is dropped. So is a row that the rows made from the entries holding its seq leave out. A session deleted meanwhile shows its deleted page.
