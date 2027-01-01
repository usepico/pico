# @usepico/workspaces-ui

Lists your workspaces and their sessions in the desktop window, marks the ones that run, ask you something or failed, and opens one in a click.

![Sessions by workspace: a pinned one, times, and the marks Needs you, Running and Failed](docs/tree.png)

A row ends with its last message's time, or a mark: a purple `?` Needs you, a spinner Running, a red diamond Failed or a small dot Unread. [What a row shows](docs/what-a-row-shows.md) has the rest.

## How it behaves

- A click opens the session in place of an open one. Command+click (Control+click outside a Mac) opens it beside.
- A right click, the Menu key or a long press opens a menu: Pin, Open to the side, Copy ID and Archive for a session, Rename, Change folder and Archive for a workspace.
- Archive shows "Archived" with an Undo.
- A pinned session goes to the group Pinned, on every device, and its row ends with its workspace name.
- A button right of New session picks the grouping on this device: "Group by workspace" (the default) or "Needs you first".
- A group draws its first few sessions, and every session with a mark, every draft and the open one. The rest is behind "Show N more". A click on a heading collapses it.

[Groups and folding](docs/groups-and-folding.md) says which sessions each group holds and draws, and what the "Needs you" pill does.

## Watch out

- A new mark or message moves no row while the pointer is over the list: [The list holds still](docs/the-list-holds-still.md).
- New session starts in the workspace of the conversation in use, and reuses a blank draft in use: [New session](docs/new-session.md).
- Late or missing plugins: [Which sessions show](docs/which-sessions-show.md) and [When data is late](docs/when-data-is-late.md). To change a row or the search box: [Replace the session row](docs/replace-the-session-row.md) and [Search and mentions](docs/search-and-mentions.md).
