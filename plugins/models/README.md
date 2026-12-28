# @usepico/models

Lists the models of the providers plugins register, checks a model against them, and sends each request to it through its provider's action.

Owns: the hook `pico/models/providers`, and the terms provider, model ref, effort, message, reply and usage. A model ref is the named type `pico/models/ModelRef` in JSON Schema.

Rules for other plugins:

- A plugin that adds models registers them with the `providers` hook and answers their requests with an action of its own. `pico/models` checks each model and effort against the hook's value before it calls that action.
- Other plugins send requests with `pico/models/reply`, not with a provider's action, which leaves the model and effort unchecked.
