# Use the model picker

## Render it

`ModelPicker` switches the model itself. Code that renders it passes only the session. The open picker stands 8 px above the model chip.

It emits `Reported` with a sentence that says why a switch failed, and with `null` when the picker is opened again and once that no longer holds. Code that renders it shows the sentence as an alert.

## Replace it

A replacement of `ModelPicker` puts the model in the start of the session's draft while there is one, and else calls `pico/loop/set-model`. It then calls `Drafts.chose`, so that the next new session starts with that model. It may leave `Reported` out.

A daemon plugin whose UI plugin replaces `ModelPicker` requires `ModelsUiApi`.

## Name a model

UI code that names a model reads the `ModelName` query and joins it with the effort through `modelLabel`. It provides `readyModels` to the component, which works with `pico/models-ui` off.

## The settings control

`ModelSelect` is a `Control` of `@usepico/settings-ui/api`. It reports the model picked as `Changed`, `null` for the empty choice, and saves nothing.

This plugin imports that API but does not require `pico/settings-ui`: with it off, `ModelPicker` still works.
