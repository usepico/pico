# @usepico/settings-tools

Lets the model read and change pico's settings when you ask it to, such as how long automations are kept.

The model finds the tools with `tool_search` and calls them with `tool_run`:

```
tool_run settings_list {}
-> acme/dial/volume: Volume
   How loud the dial plays, from 1 to 10.
   value: 5 (the default)
   accepts: {"type":"integer","minimum":1,"maximum":10}

tool_run settings_save {"set": {"acme/dial/volume": 7}}
-> Saved acme/dial/volume.

tool_run settings_save {"set": {"acme/dial/volume": 11}}
-> settings_save (pico/settings-tools/save) failed: Nothing was saved. The problem is:
   - acme/dial/volume: Expected a value between 1 and 10
```

## How it behaves

- `settings_save` saves all of a call or none. A refused call lists every problem.
- A setting that applies only when pico restarts says so, when listed and when saved.
- A plugin that is off has no settings in the list.

## Watch out

- The model can read and change every setting that [pico/settings](../settings/README.md) lists. Never keep a secret in a setting. A secret is listed as set or not set, and no tool changes it.
