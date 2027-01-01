# Search and mentions

## Sessions group of the search box

The group is in the search box that Mod+K opens and in the New tab box. It lists the sessions the tree has before the groups hook runs, so a session that a handler hides from the tree is still listed. That holds also while no tree is on screen and while pico is away, as far as the window has the lists saved.

- An empty query lists the five sessions used last, without drafts and without the one shown in the Panel in use, or in the New tab box's Panel that asked.
- A query lists at most 20 sessions that match, drafts among them.
- After the matches that are not archived, it lists archived root sessions that match by title or by the name of their workspace, before the cut to 20. Their detail reads the workspace name, or "No workspace", then " · Archived".
- Being archived does not make a session match the word "archived", and the detail text "No workspace" does not make it match either. A session still matches by its own title, so "Archived payments" matches "archived". "No workspace" finds the sessions in no workspace that are not archived. An empty query lists no archived session.
- A failed list of archived workspaces leaves out the sessions in them.
- A pick opens the session where it is shown already. In the New tab box the detail of an open session reads "Go to open tab", an archived one included.
- The group answers once the lists are there, says "pico is not connected." while pico is away and the window holds none, and puts the order of use in when pico sends it.

## Workspaces group

It answers only a query. A pick starts a new session in that workspace, in the New tab box's Panel that asked, and reuses a blank draft that Panel shows.

## The list typing @ opens

The group Sessions of the list that `@` opens lists the five used last for an empty query, and otherwise the sessions the typed words find, 20 at most in the order of the search box. Each shows its title cut to 60 characters with its workspace beside it. Two sessions with the same label and workspace get "Created 6m ago" after the workspace, and when that is the same too, the last four characters of their ids.

It leaves out the session written in, drafts, archived sessions and child sessions.
