# @usepico/settings-tools

Lets a session's model list the settings of the plugins that are on and save or reset their values, through the actions the settings page uses.

Owns: the `settings` tool group.

Rules for other plugins:

- Every setting that `pico/settings` lists is open to the model, with its value. No secret goes in a setting.
