# @usepico/models-ui

Shows which model and effort a session uses, and lets you search the ready models and switch to another model or effort.

![The model picker open, narrowed to three models](docs/picker.png)

## How it behaves

- The picker opens from the model chip in the bottom row of the [`composer-ui`](../composer-ui/README.md) field.
- Typing narrows the list. ↑↓ moves between models, ←→ changes the effort, and Enter selects.
- A switch applies to the session at once, or to the draft of a new chat. The next new chat starts with the model you chose last.
- When a switch fails, the field shows "The model could not be changed:" and the reason.
- The Settings page draws a setting of type `pico/models/ModelRef` as the same list. The Settings page saves the model you pick.

## Watch out

- To render or replace the picker, and to show a model's name, read [Use the model picker](docs/model-picker.md).
