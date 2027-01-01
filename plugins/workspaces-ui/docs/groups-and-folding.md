# Groups and folding

## The two groupings

"Group by workspace" is the default. It has one group for each open workspace, and Pinned above them when a session is pinned.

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

Each group also draws every session with a mark, every draft and the session shown in the Panel in use, so it may draw more. The rest is behind "Show N more".

A click on a heading collapses its group. A collapsed heading shows how many of its sessions have each mark.

## The Needs you pill

When a drawn session that needs you is scrolled out of view, a pill says "Needs you", or "2 need you" for two. A press on it scrolls to the nearest of them.
