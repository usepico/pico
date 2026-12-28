# @usepico/workspaces-ui

Shows the open workspaces, their root sessions by title, each with the mark `pico/unread/list` gives it (Needs you, Running, Failed or Unread), and the drafts of new sessions in the desktop window, in a Space's sidebar or a tab, and opens a clicked session's conversation in the place of an open one, or beside it at Command+click on a Mac and Control+click elsewhere. While no workspace is open, it offers a new one.

Owns: the Feature `pico/workspaces-ui/tree`, and the opener "New session".

Rules for other plugins:

- With `pico/unread` off, the tree marks Needs you and Running from `pico/loop/states` and draws no Failed or Unread. It reads `pico/loop/states` only then, as that stream sends every session at each change.
