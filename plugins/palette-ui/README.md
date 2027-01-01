# @usepico/palette-ui

Opens one search box over the desktop window with Mod+K (Ctrl+K, or ⌘K on a Mac). It lists commands, pages, sessions and whatever other plugins add, and a pick runs or opens it.

![The search box after typing "set": a session, the command Open settings and the Settings page](docs/box.png)

The picture is from Linux. A Mac writes the key of Open settings as `⌘,`.

## How it behaves

- Mod+K again closes the box.
- The same box opens as "New tab" for Mod+T (which closes it again), the + of a Panel and Open… of an empty Panel. A pick opens its tab in the Panel that asked, or shows it where it is open.
- A group with no rows shows nothing. "No matching results." shows only when every group has answered and none has a row.
- A command shows its key when it has one in the sidebar now chosen, and a command that fails shows a one-line reason, both through [`keys-ui`](../keys-ui/README.md).
- A group that throws, fails or sends a malformed row shows a line such as "Notes could not be searched." The other groups go on.

## Watch out

- With `palette-ui` off, the + of a Panel and Mod+T show the window's own dropdown.
- To add a group of your own, read [Add a group to the search box](docs/add-a-group.md).
