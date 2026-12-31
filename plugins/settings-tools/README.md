# @usepico/settings-tools

Lets the model read and change pico's settings when you ask it to, such as how long automations are kept.

The model finds the tools with `tool_search` and calls them with `tool_run`:

```
tool_run {"name": "settings_list", "args": {}}
→ acme/dial/volume: Volume
   How loud the dial plays, from 1 to 10.
   value: 5 (the default)
   accepts: {"type":"integer","minimum":1,"maximum":10}

tool_run {"name": "settings_save", "args": {"set": {"acme/dial/volume": 7}}}
→ Saved acme/dial/volume.

tool_run {"name": "settings_save", "args": {"set": {"acme/dial/volume": 11}}}
→ settings_save (pico/settings-tools/save) failed: Nothing was saved. The problem is:
   - acme/dial/volume: Expected a value between 1 and 10
```

## How it behaves

- `settings_save` saves all of a call or none. A refused call lists every problem.
- When a saved value applies only after a restart, the answer says so, in the list and after a save.
- A plugin that is off has no settings in the list.

## Watch out

- The model can read and change every setting that [pico/settings](../settings/README.md) lists. A secret is kept apart from settings: the list shows it as set or not set, and no tool changes it. Never keep one in a setting.
