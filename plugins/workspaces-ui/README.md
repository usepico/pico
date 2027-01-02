# @usepico/workspaces-ui

Lists your workspaces and their sessions in the desktop window, marks the ones that run, ask you something or failed, and opens one in a click.

![Sessions by workspace: a pinned one, times, and the marks Needs you, Running and Failed](docs/tree.png)

A row ends with its last message's time, or a mark: a `?` in the theme's accent color Needs you, a pause sign Paused, a spinner Running, a red diamond Failed or a dot Unread. [What a row shows](docs/what-a-row-shows.md) has the rest.

## How it behaves

- A click opens the session in place of an open one. Command+click (Control+click elsewhere) opens it beside.
- A right click, the Menu key or a long press opens a menu: Pin or Unpin, Open to the side, Copy ID and Archive for a session; Rename, Change folder and Archive for a workspace.
- A pinned session goes to Pinned, on every device, and its row ends with its workspace name, if it has one. In "Needs you first", one that asks or failed is in Needs you.
- A button right of New session picks this device's grouping: "Group by workspace" (default) or "Needs you first".
- A group draws its first few sessions, those with a mark, drafts with text and the open one. "Show N more" holds the rest. A heading collapses its group.

[Groups and folding](docs/groups-and-folding.md) says which sessions each group holds and draws, and the "Needs you" pill.

## Watch out

- A new mark or message moves no row while the pointer is over the list: [The list holds still](docs/the-list-holds-still.md).
- New session starts in the workspace of the conversation in use, unless the entry names one: [New session](docs/new-session.md).
- Which sessions show, and late or missing plugins: [Which sessions show](docs/which-sessions-show.md) and [When data is late](docs/when-data-is-late.md). To change a row or the search: [Replace the session row](docs/replace-the-session-row.md), [Search and mentions](docs/search-and-mentions.md).
