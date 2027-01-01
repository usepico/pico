# New session

New session, from any of its entries, starts a draft. When the conversation in use is itself a blank draft, it reuses that draft instead of starting another, and moves it to the workspace below when that differs. The draft's workspace is the first of these that applies:

1. The workspace the entry names, when it is open. The Workspaces group of the search box names one.
2. The workspace the draft in use started in, or none when it started in none. The first open workspace when that one is no longer open.
3. The first open workspace, when no conversation is in use.
4. The workspace of the conversation in use.
5. No workspace, when the conversation in use is in none. This also holds for a session sent a moment ago, and for a child.
6. The first open workspace, when pico does not answer within half a second, does not have the session, or the session's workspace is archived.

With no workspace open, the draft has none.

`Mod+N` with the Sessions sidebar chosen runs the command `pico/workspaces-ui/new-session`, which opens the same new session in the Panel in use.

A window's first open starts from the preset `pico/workspaces-ui/chat` by default.
