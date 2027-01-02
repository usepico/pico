# Replace the conversation

## The list of rows

`RowList` draws every list of rows: the conversation's, and the one inside an opened steps row. A plugin that replaces it changes both.

It puts `rowAttributes(row)` from `pico/conversation-ui/api` on the element of each row. A place finds the row of a seq by it, and the sides find the row at the reading position. The conversation shades the row it marks wherever the list draws it. A list that leaves the attributes out still opens the session at its usual place, but no message is scrolled to or marked.

It draws `RowFooter` right after every row's `RowView`, in the same list item. `RowFooter` shows nothing for a row that is not an assistant text with a time or a message of the user. Under a message it shows the items that say `under: "message"` and then those that say `under: "pager"`, in one row. When the row of a message holds an edit or a message that failed to send, its `RowView` draws that slot with `data-slot`, and `RowFooter` draws nothing, since the slot's composer has its own row.

The rows come from the line the window shows of the session, which may be an older version of a message: the row of a message is keyed by the message before it, so it stays in the list while the window turns to another version. A list that keys its rows by seq remounts them on each turn, and the pager in them loses its focus.

- A replacement that renders the original list keeps the footers.
- One that draws the rows itself renders `RowFooter` after each row, in the same element as the row's view, because the footer shows while the pointer is on that element.

Where the browser keeps the scroll in place itself, rows more than one view height from the view may not be laid out or drawn (`content-visibility: auto`), and what they draw outside their box is cut. A `RowView` or footer item can measure its row, or draw outside its box, only while the row is near the view or holds an expanded item, `aria-expanded="true"`.

## Outline and content

The device keeps the outline of a session: its entries without the thinking texts, tool inputs, tool results, and the text of a notice after its first line. The window fetches the content of a steps row, or of a notice row with more text, when the user opens it.

A plugin that shows tool inputs or results before that writes an entry of its own from its daemon half, which reaches the `rows` hook whole.

Only the owner's steps and notice `RowView`s ask for that content. A plugin that replaces one of them shows the owner's inside its own through `UiPlugin.original`. A notice row it draws from `firstLine` alone shows the first line only.

## The whole conversation

A plugin that replaces `Conversation` has the session and calls `Entries.load` itself.

It reports to `pico/unread/read` only the newest entry it holds, and only while the window is in front, nothing hides the conversation and its end is scrolled into view. Nothing is reported with `pico/unread` off.
