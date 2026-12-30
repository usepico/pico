# @usepico/files-tools

Reads text files, and through readers other plugins register anything else, and edits and writes text files, for a session's model, and keeps per session the file versions it has read, so an edit or a rewrite applies only to the text the model saw. It also finds files and folders by name for a person typing @.

Owns: the `files` tool group, the hook `pico/files-tools/readers` and the term reader: an action that turns a path `read` was given into another path or an image.

Rules for other plugins:

- `find` is for a person's @ list and is not a tool for the model. Its listing of a folder is shared and cached for 5 seconds; call it for each change of the typed text and interrupt the older call, which stops its ranking.
