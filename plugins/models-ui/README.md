# @usepico/models-ui

Shows a session's model and effort in the desktop window, and lets the user search the ready models and switch the session to another model or effort.

Owns: the Feature `pico/models-ui/model-picker` and the names and effort labels of models as people read them.

Rules for other plugins:

- `ModelPicker` switches the model itself. Code that renders it puts it in a `form`, on whose top edge the open picker stands, and passes only the session.
- `ModelPicker` emits `Reported` with a sentence that says why a switch failed, and with null once that no longer holds. Code that renders it shows the sentence as an alert.
- A replacement of `ModelPicker` puts the model in the start of the session's draft while there is one, and else calls `pico/loop/set-model`. It then calls `Drafts.chose`, so that the next new session starts with that model. It may leave `Reported` out.
- UI code that names a model reads the `ModelName` query and joins it with the effort through `modelLabel`. It provides `readyModels` to the component, which works with `pico/models-ui` off.
- A daemon plugin whose UI plugin replaces `ModelPicker` requires `ModelsUiApi`.
