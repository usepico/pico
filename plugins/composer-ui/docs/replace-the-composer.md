# Replace the composer

A plugin that replaces the Feature `pico/composer-ui/composer` takes over what the composer does for the session.

## The draft

What a composer holds is the session's draft in `Drafts` of `pico/ui`. All composers of one session show the same draft, and a composer shows what another plugin changes in it. A replacement goes on from the same draft.

## Sending

`Composer` sends to the session itself, and makes the session first when its draft has a start. Code that renders `Composer` passes the session.

A replacement that lets the user send a message:

- calls `pico/workspaces/open` and `pico/loop/create` for a draft that has a start, passing `workspace: null` to open when the start's workspace is `noWorkspace` (`"none"`) of `@usepico/ui/client`, which is the user's choice of no workspace;
- adds the draft's images only then;
- calls `pico/loop/send`;
- renders `ModelPicker` of `pico/models-ui` when it lets the user switch models.

## A draft with no workspace chosen

A draft whose start has `workspace: null` has no workspace chosen, and so has no message to send yet. `Composer` emits `NeedsWorkspace` with an `ask` number at a send of it, keeps the text and images in the field, and sends only when the page passes `answer` with that `ask` and the outcome `chosen`.

A page that renders `Composer` for such a draft handles `NeedsWorkspace`. It answers `chosen` once the draft holds the workspace the user chose or made, or `withdrawn` when the user gave up, and the composer sends nothing on `withdrawn`.

A replacement does the same: it sends nothing for such a draft except on `chosen` for its own latest `ask`. A draft whose start has `noWorkspace` is a choice and sends at once.

## Stop

`Composer` turns its send button into Stop while the session's run is open and the field is empty, and keeps Send for a run that `pico/loop/states` says is paused, whose Stop is in [conversation-ui](../../conversation-ui/README.md). A click calls `pico/loop/interrupt`. All composers of the session show Stopping until the run ends, and Stop is disabled while pico is away. A replacement that lets the user send a message gives the user another way to stop the run.

`SendButton` and `AttachButton` are Features a plugin replaces to restyle them. The composer:

- decides what a press of `SendButton` does from its own state when `Pressed` arrives, never from the view;
- ignores the form's own submit;
- keeps a held Enter and the second click of a double click on Stop from the view.

A view emits `Pressed` once for each act of the user, in the task of that act. A `Pressed` that arrives once Stop is drawn stops the run, as a press of Stop. If a view throws or the list has no send item, pico's own send button shows for as long as a run can be stopped.
