# Replace the session row

Replace the Feature `pico/workspaces-ui/session-row` to draw a session differently. To move, split or hide sessions, use the hook `pico/workspaces-ui/groups` instead. It does not change the search box or Ctrl+Tab.

## What a replacement draws

- Only the content of a row. Pico keeps the control that opens the session and its menu, so the content may hold buttons and several lines. Presses on anything else in it go to that control.
- The session's `mark` and its time (`lastMessage`). Pico shows its own slot and its Archive button only with its own content. The mark's word stays in the control's spoken name.
- The workspace's name too, when the prop `showsWorkspace` is true. It is true in Pinned and in every group of "Needs you first".
- Its own unpin control. Pico draws no Unpin button for a replacement. The prop `pinned` says the session is pinned, and you unpin from the menu or with a button of your own that calls `pico/pins/pin`.

## What pico does for it

- While the row's menu is open, no click reaches the content, because a long press on a touch screen ends with one.
- When the row moves to another group while it, or a button of its content, has the focus, pico gives the focus to the row's control.
