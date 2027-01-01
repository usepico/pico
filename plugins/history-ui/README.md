# @usepico/history-ui

Adds a History page where you find any past session, archived ones included, and a Messages group in the search box that finds a message by its words.

![The History page after searching for "webhook": the session, the message that holds the word, its workspace and its age](docs/page.png)

## How it behaves

- The page lists every root session by day, newest message first, with its workspace. A session with no message sorts by its creation time.
- All and Archived narrow the list, a menu picks a workspace, and the search box looks at titles and messages.
- A click opens a session. Mod+click opens it beside, at the message when the search found the session by one.
- An archived row has Unarchive, which brings the session back without starting a run.
- Typing in the search box ([`palette-ui`](../palette-ui/README.md)) also lists Messages, last: the snippet with the words marked, and the session's title.
- The Sessions sidebar gets a History entry at the bottom, while [`workspaces-ui`](../workspaces-ui/README.md) is on.

## Watch out

- Both parts are off while `pico/history`, [`conversation-ui`](../conversation-ui/README.md) or `palette-ui` is off.
- Child sessions are in neither the page nor Messages.
- Without `pico/loop`, no session is archived and none has a message time.
- The rules for timing, retries and what shows while pico is away are in [How the page and Messages search](docs/how-it-searches.md).
