# @usepico/mentions

Shows the model a readable `@name` and a short `<mention>` block for each mention marker in a message, and stores the message as written.

Owns: the marker `[@name](mention:<type>?id=<id>)` with its writer, its parser and `readMention`, which reads one link destination, in `@usepico/mentions/api`, the term mention type, and the hook `pico/mentions/expand`.

Rules for other plugins:

- A plugin that gets a link destination that may be a mention, such as in the `pico/ui/links` hook, reads it with `readMention` and has no parser of its own.
- A type is `<your plugin name>/<name>`. Export its name from your api, and answer it in `pico/mentions/expand` with a short reference such as an absolute path, never content.
- A marker is expanded again in every request and nothing is stored, so a type must answer from its marker alone.
- Without pico/mentions, markers reach the model as written. A plugin that handles `expand` needs no `requires` entry for it.
