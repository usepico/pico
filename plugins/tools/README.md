# @usepico/tools

Gives the model the tools that plugins provide. Some are in every request, and the rest it finds when it needs them.

A request with tools that are always sent (files) and tools the model must look up (settings), and the model finding and running one of those:

```
tools in the request: edit, read, write, tool_search, tool_run
last system part:
Deferred tools (tool_search finds, tool_run calls):
- settings (settings_list, settings_save): List and change pico's settings, such as how long automations are kept.

tool_search {"query": "settings"}
→ settings_save (pico/settings-tools/save): Change settings in one step that sav…
   {"type":"object","properties":{"set":{"type":"object","description":"Each key …

   settings_list (pico/settings-tools/list): List the settings of pico and of the…
   {"type":"object","additionalProperties":false}

tool_run {"name": "settings_list", "args": {}}
→ No setting or secret is declared.
```

## How it behaves

- A plugin registers a group of tools, which share a one-line description, with the `pico/tools/register` hook. Each tool names the action that runs it, and is eager or deferred. Their fields are described in `src/api.ts`.
- An eager tool is in every request. A deferred tool is named in the system prompt, found with `tool_search`, and called with `tool_run`.
- A tool's input comes from its action's schema. Fields the model must not choose, such as the session, are filled from the call.
- Which tools a session sees is decided by the `pico/tools/session-tools` hook, as [profiles](../profiles/README.md) does.

## Watch out

- A tool name registered twice refuses the start. `tool_search` and `tool_run` belong to this plugin.
- A plugin that fails to register has no tools until pico restarts.
