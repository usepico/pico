# Replace the conversation

## The list of rows

`RowList` draws every list of rows: the conversation's, and the one inside an opened steps row. A plugin that replaces it changes both.

It puts `rowAttributes(row)` from `pico/conversation-ui/api` on the element of each row. `data-type` and `data-key` name the row, which tells apart the rows that list one seq, such as the texts before and after a tool call of one reply, and a row that lists none. A place finds the row of a seq by `data-seqs`, the tab's kept place is the type and key of the row at the top of the view, with the seq of the nearest row at or before it, and the row is found again by type and key, else as the last row whose first seq is at or below that seq, and the sides find the row at the reading position. The conversation shades the row it marks wherever the list draws it. A list that leaves the attributes out still opens the session at its usual place, but no message is scrolled to or marked, and the tab keeps no place.

It draws `RowFooter` right after every row's `RowView`, in the same list item. `RowFooter` shows nothing for a row that is not an assistant text with a time or a message of the user, and under a message only the items that say `under: "message"`; the list dims the rows from its `dimFrom` seq with `data-dimmed`.

- A replacement that renders the original list keeps the footers.
- One that draws the rows itself renders `RowFooter` after each row, in the same element as the row's view, because the footer shows while the pointer is on that element.

Where the browser keeps the scroll in place itself, rows more than one view height from the view may not be laid out or drawn (`content-visibility: auto`), and what they draw outside their box is cut. A `RowView` or footer item can measure its row, or draw outside its box, only while the row is near the view or holds an expanded item, `aria-expanded="true"`.

## Outline and content

The device keeps the outline of a session: its entries without the thinking texts, tool inputs, tool results, and the text of a notice after its first line. The window fetches the content of a steps row, or of a notice row with more text, when the user opens it.

A plugin that shows tool inputs or results before that writes an entry of its own from its daemon half, which reaches the `rows` hook whole.

Only the owner's steps and notice `RowView`s ask for that content. A plugin that replaces one of them shows the owner's inside its own through `UiPlugin.original`. A notice row it draws from `firstLine` alone shows the first line only.

## The whole conversation

A plugin that replaces `Conversation` has the session and calls `Entries.load` itself. It keeps and restores the tab's place itself through `TabPlace`, or the tab opens at the end.

It reports to `pico/unread/read` only the newest entry it holds, and only while the window is in front, nothing hides the conversation and its end is scrolled into view. Nothing is reported with `pico/unread` off.
