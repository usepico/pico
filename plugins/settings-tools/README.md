# @usepico/settings-tools

Lets a session's model list the settings of the plugins that are on and save or reset their values, through pico/settings' own actions.

Owns: the `settings` tool group.

Rules for other plugins:

- Every setting that `pico/settings` lists is open to the model, with its value. No secret goes in a setting: a secret is listed with whether it is set, never its value, and no tool changes it.
