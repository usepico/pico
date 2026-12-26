# @usepico/composer-ui

Shows the field where the user types a message to one session and attaches images to it, with the session's model picker below, sends the message, and keeps a message it could not send until the session holds it or the user retries or discards it.

Owns: the Feature `pico/composer-ui/composer`, the term composer, the message field with its attached images and unsent messages, and the term unsent message, one in a draft whose sending failed or whose window closed before pico answered.

Rules for other plugins:

- What a composer holds is the session's draft in `Drafts` of `pico/ui`: all composers of one session show the same, and a composer shows what another plugin changes in it. A plugin that replaces the composer goes on from the same draft.
- `Composer` sends to the session itself, and makes it first when its draft has a start. Code that renders it passes only the session, and a replacement that lets the user send a message calls `pico/workspaces/open` and `pico/loop/create` for such a draft, adds its images only then, and calls `pico/loop/send`, and one that lets the user switch models renders `ModelPicker` of `pico/models-ui`.
- Code that shows the composer gives `Composer.render` a `fallback` that says the message field is missing, for when `pico/composer-ui` is off.
- A daemon plugin whose UI plugin replaces the composer requires `ComposerUiApi`.
