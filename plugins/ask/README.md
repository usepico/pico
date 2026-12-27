# @usepico/ask

Lets a session's model ask the user to decide something with the `ask` tool, which the user answers on a card in place of their message field, and sends the answers as the user's next message.

Owns: the tool group `ask`, the entry kind `pico/ask/ask`, the panel type `pico/ask/card`, and the term open ask, the newest ask entry that the conversation shows, as long as no message that is not a notice came after it.

Rules for other plugins:

- The tool stores its questions as one `pico/ask/ask` entry and ends the run WaitingForUser through `pico/loop/wait-for-user`, so the run ends before the user answers and the answer starts a new one, maybe hours later.
- A plugin that must know whether a question is open uses `openAsk` of `@usepico/ask/open` on the session's entries, which the daemon and the card share. A notice, an interrupt and the end of a run leave an ask open; a message from the user and a rewind that hides the ask close it.
- Child sessions do not get the tool: `pico/ask` drops it in `pico/tools/session-tools` for a session that `pico/sessions/parent` answers a parent for, and for every session when that lookup fails. Without `pico/sessions` no session is a child.
- `pico/ask/answer` is the only way an answer reaches the session: it writes one message with an id derived from the ask, so an answer sent twice or from two windows is one message.
- The plugin is off while `pico/conversation-ui` or `pico/composer-ui` is, so that the model never asks what nobody can see.
