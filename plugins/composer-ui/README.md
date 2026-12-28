# @usepico/composer-ui

Shows the field where the user types a message to one session and attaches images to it, with the session's model picker below, sends the message, and keeps a message it could not send until the session holds it or the user retries or discards it.

Owns: the Feature `pico/composer-ui/composer`, the term composer, the message field with its attached images and unsent messages, the term unsent message, one in a draft whose sending failed or whose window closed before pico answered, and the term panel with the hook `pico/composer-ui/panels`, a card the composer shows above its message field.

Rules for other plugins:

- What a composer holds is the session's draft in `Drafts` of `pico/ui`: all composers of one session show the same, and a composer shows what another plugin changes in it. A plugin that replaces the composer goes on from the same draft.
- `Composer` sends to the session itself, and makes it first when its draft has a start. Code that renders it passes the session, and a replacement that lets the user send a message calls `pico/workspaces/open` and `pico/loop/create` for such a draft, adds its images only then, and calls `pico/loop/send`, and one that lets the user switch models renders `ModelPicker` of `pico/models-ui`.
- A draft whose start has no workspace has no message to send yet: `Composer` emits `NeedsWorkspace` with an `ask` number at a send of it, keeps the text and images in the field, and sends only when the page passes `answer` with that `ask` and the outcome `chosen`. A page that renders `Composer` for such a draft handles `NeedsWorkspace` and answers `chosen` once the draft holds the workspace the user chose or made, or `withdrawn` when the user gave up; the composer sends nothing on `withdrawn`. A replacement does the same: it sends nothing for such a draft except on `chosen` for its own latest `ask`.
- `Composer` turns its send button into Stop while the session's run is open and the field is empty, and a click calls `pico/loop/interrupt`. All composers of the session show Stopping until the run ends, and Stop is disabled while pico is away. A replacement that lets the user send a message gives the user another way to stop the run.
- Code that shows the composer gives `Composer.render` a `fallback` that says the message field is missing, for when `pico/composer-ui` is off.
- A daemon plugin whose UI plugin replaces the composer requires `ComposerUiApi`.
- A UI plugin that wants the user's attention in the composer adds a panel of its own type to the panels hook and provides `PanelView` of that type. A panel that takes the message field's place emits `Takes` and `Gives`, and tells which it is when it starts, since the composer may still count an earlier panel of its type; the draft, the unsent messages and the refusals stay. It checks `document.activeElement.matches("[data-message-field]")` before it takes the place and moves the focus into itself only then, as the field would lose it.
