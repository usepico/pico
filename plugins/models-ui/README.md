# @usepico/models-ui

Shows a session's model and effort in the desktop window, lets the user search the ready models and switch the session to another model or effort, and draws the control of a setting whose type is `pico/models/ModelRef`.

Owns: the Feature `pico/models-ui/model-picker`, the Feature `pico/models-ui/model-select`, which the Settings page draws for a `pico/models/ModelRef` setting, and the names and effort labels of models as people read them.

Rules for other plugins:

- `ModelPicker` switches the model itself. Code that renders it puts it in a `form`, on whose top edge the open picker stands, and passes only the session.
- `ModelPicker` emits `Reported` with a sentence that says why a switch failed, and with null once that no longer holds. Code that renders it shows the sentence as an alert.
- A replacement of `ModelPicker` puts the model in the start of the session's draft while there is one, and else calls `pico/loop/set-model`. It then calls `Drafts.chose`, so that the next new session starts with that model. It may leave `Reported` out.
- UI code that names a model reads the `ModelName` query and joins it with the effort through `modelLabel`. It provides `readyModels` to the component, which works with `pico/models-ui` off.
- A daemon plugin whose UI plugin replaces `ModelPicker` requires `ModelsUiApi`.
- `ModelSelect` is a `Control` of `@usepico/settings-ui/api` and reports the model picked as `Changed`, null for the empty choice, and saves nothing. This plugin imports that API but does not require `pico/settings-ui`: with it off, `ModelPicker` still works.
