# @usepico/ask

Lets a session's model ask the user to decide something with the `ask` tool, which the user answers on a card in place of their message field, and sends the answers as the user's next message.

Owns: the tool group `ask`, the entry kind `pico/ask/ask`, the panel type `pico/ask/card`, and the term open ask, the newest ask entry that the conversation shows, as long as no message that is not a notice came after it.

Rules for other plugins:

- A run that asks ends WaitingForUser before the user answers, and the answer starts a new run, maybe hours later. A plugin that reacts to a run's end must expect that.
- The plugin requires `pico/conversation-ui` and `pico/composer-ui` and is off while either is, so that the model never asks what nobody can see.
- The first question of an ask is the `about` of the wait it starts, which `pico/sessions/attention` shows for the session.
