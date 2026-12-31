# @usepico/mentions

Shows the model a readable `@name` and a short `<mention>` block for each mention marker in a message, and stores the message as written.

Owns: the marker `[@name](mention:<type>?id=<id>)` with its writer and parser in `@usepico/mentions/api`, `namedMentions`, which shows each marker of a text as its @name and a marker the text cut off as the name so far, the term mention type, and the hook `pico/mentions/expand`.

Rules for other plugins:

- A type is `<your plugin name>/<name>`. Export its name from your api, and answer it in `pico/mentions/expand` with a short reference such as an absolute path, never content.
- A marker is expanded again in every request and nothing is stored, so a type must answer from its marker alone.
- Without pico/mentions, markers reach the model as written. A plugin that handles `expand` needs no `requires` entry for it.
