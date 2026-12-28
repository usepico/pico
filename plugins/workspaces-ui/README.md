# @usepico/workspaces-ui

Shows the open workspaces, their root sessions by title, each with the mark `pico/unread/list` gives it (Needs you, Running, Failed or Unread), and the drafts of new sessions in the desktop window, in a Space's sidebar or a tab, and opens a clicked session's conversation in the place of an open one, or beside it at Command+click on a Mac and Control+click elsewhere. A right click, the Menu key or a long press opens a menu: Open to the side, Copy ID and Archive for a session, Rename, Change folder and Archive for a workspace, and Open to the side for a draft. An archive shows Archived with an Undo below the tree. While no workspace is open, it offers a new one.

Owns: the Features `pico/workspaces-ui/tree` and `pico/workspaces-ui/edit-workspace`, and the opener "New session".

Rules for other plugins:

- The tree leaves out the sessions that `pico/loop/states` says are archived, and lists every session while `pico/loop` is off. It reads that stream only for the ids of the archived sessions, so that a run's start or end draws nothing, and also for the marks Needs you and Running while `pico/unread` is off, when it draws no Failed or Unread.
- Archiving a session does not archive its child sessions' rows: children are not in the tree, and `pico/sessions` archives them with their parent and does not unarchive them at Undo.
