# @usepico/files-tools

Reads text files, and through readers other plugins register anything else, and edits and writes text files, for a session's model, and keeps per session the file versions it has read, so an edit or a rewrite applies only to the text the model saw.

Owns: the `files` tool group, the hook `pico/files-tools/readers` and the term reader: an action that turns a path `read` was given into another path or an image.
