# @usepico/workspaces-ui

Shows the open workspaces, their root sessions by title, each with the mark `pico/unread/list` gives it (Needs you, Running, Failed or Unread), and the drafts of new sessions, those without a workspace first in a group called No workspace, in the desktop window, in a Space's sidebar or a tab, and opens a clicked session's conversation in the place of an open one, or beside it at Command+click on a Mac and Control+click elsewhere. A right click, the Menu key or a long press opens a menu: Open to the side, Copy ID and Archive for a session, Rename, Change folder and Archive for a workspace, and Open to the side for a draft. An archive shows Archived with an Undo below the tree.

Owns: the Feature `pico/workspaces-ui/tree`, the search box groups `pico/workspaces-ui/sessions` and `pico/workspaces-ui/workspaces`, and the opener "New session", the preset `pico/workspaces-ui/chat`, which a window's first open starts from by default, and the command `pico/workspaces-ui/new-session`, which `pico/keys-ui` binds to `Mod+N` while the Sessions sidebar is chosen and which opens the same new session in the Panel in use, as a draft without a workspace while none is open.

Rules for other plugins:

- The tree leaves out the sessions that `pico/loop/states` says are archived, and lists every session while `pico/loop` is off. It also reads that stream for the marks Needs you and Running while `pico/unread` is off, when it draws no Failed or Unread.
- Its Sessions group of `pico/palette-ui` lists what the tree shows, also while no tree is on screen and while pico is away, as far as the window has the lists saved: the five sessions used last, the one shown in the Panel in use left out, for an empty query, and else at most 20 that match, and it opens one where it is shown already. Its Workspaces group answers only a query, and starts a new session in the workspace chosen.
