# @usepico/workspaces-ui

Lists your workspaces and their sessions in the desktop window, marks the ones that run, ask you something or failed, and opens one in a click.

![Sessions by workspace: a pinned one, times, and marks for a session that asks, one that runs and one that failed](docs/tree.png)

A row ends with the time of its last message, or with a mark: `?` Needs you, a spinner Running, Failed or Unread. [What a row shows](docs/what-a-row-shows.md) has the rest.

## How it behaves

- A click opens the session's conversation in place of an open one. Command+click on a Mac or Control+click elsewhere opens it beside.
- A right click, the Menu key or a long press opens a menu. A session has Pin, Open to the side, Copy ID and Archive. A workspace has Rename, Change folder and Archive.
- Archive shows "Archived" with an Undo below the list.
- A pinned session goes to the group Pinned, on every device.
- A button right of New session picks the grouping on this device: "Group by workspace", or "Needs you first" with the groups Needs you and Recent.
- A group draws its first five sessions, and every session with a mark, every draft and the open one. The rest is behind "Show N more". A click on a heading collapses it.
- Buttons below the list open pages that plugins add. A pill says "Needs you" when such a session is scrolled out of view.

## Watch out

- The list holds still while the pointer is over it: [The list holds still](docs/the-list-holds-still.md).
- What a late or missing plugin changes, and which workspace New session picks, are in [Which sessions show](docs/which-sessions-show.md), [When data is late](docs/when-data-is-late.md) and [New session](docs/new-session.md).
- To change a row or add to the search box, read [Replace the session row](docs/replace-the-session-row.md) and [Search and mentions](docs/search-and-mentions.md).
