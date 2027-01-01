# Groups and folding

## The two groupings

"Group by workspace" is the default. Its groups:

- Pinned, above the rest, only while a session is pinned.
- No workspace: sessions and drafts that opened in none, only while there are some.
- One group for each open workspace, also when it has no session. It then shows "No sessions".
- Archived or missing workspace: drafts whose workspace is archived or gone, only while there are some.

"Needs you first" has these groups, each only while it holds a session:

- Needs you: the sessions that ask or failed, newest first. A pinned session that asks or failed is here until its mark clears.
- Pinned: the other pinned sessions.
- Recent: every other session across all workspaces, drafts first.

In Pinned and in every group of "Needs you first", a row ends with its workspace name. The heading does not name it.

## Which sessions a group draws

| Group           | Draws                  |
| --------------- | ---------------------- |
| Pinned          | every session it holds |
| Recent          | the first nine         |
| Any other group | the first five         |

Each group also draws every session with a mark, every draft and the session shown in the Panel in use, so it may draw more. A new session with no text, image or message yet is not in the list. The rest is behind "Show N more".

A click on a heading collapses its group. Enter and Space on a heading do the same. This device keeps which groups are collapsed. A collapsed heading shows how many of its sessions have each mark.

A heading also shows how many sessions its group holds. In "Needs you first" the groups Needs you, Recent and Pinned do. By workspace only Pinned does, and only while it is collapsed with no mark to show.

## The Needs you pill

When a drawn session that needs you, other than the one shown now, is scrolled out of view, a pill says "Needs you", or "2 need you" for two. A press on it scrolls to the nearest of them.
