# @usepico/composer-ui

Shows the field where the user types a message to one session and attaches images to it, with the session's model picker below, sends the message, and keeps a message it could not send until the session holds it or the user retries or discards it.

Owns: the Feature `pico/composer-ui/composer`, the term composer, the message field with its attached images and unsent messages, and the term draft, what a composer holds for its session.

Rules for other plugins:

- A session keeps its draft while the window is open, also while no composer shows it, and all composers of one session show the same draft. A window reload drops it.
- `Composer` sends to the session itself. Code that renders it passes only the session, and a replacement that lets the user send a message calls `pico/loop/send`, and one that lets the user switch models renders `ModelPicker` of `pico/models-ui`.
- Code that shows the composer gives `Composer.render` a `fallback` that says the message field is missing, for when `pico/composer-ui` is off.
- A daemon plugin whose UI plugin replaces the composer requires `ComposerUiApi`.
