# @usepico/workspaces

Groups sessions into workspaces, each a name and some project folders. A session opened in a workspace gets a directory of its own, and the model is told the workspace.

Creating a workspace, opening a session in it, and the lines the model then reads in its system prompt (`<workspace>` is the workspace's id, `…` is the data directory):

```
create → {"id":"<workspace>"}
open → {"_tag":"Opened","cwd":"…/workspaces/<workspace>/01KDVDNA006WS0A7AS7VS1T4TR"}
the model's system prompt has
Workspace: Harbor (<workspace>)
Projects: /work/harbor-api, /work/harbor-web
```

## How it behaves

- A session stays in the workspace it first opened in. A child session starts in its parent's workspace.
- `open` does not change the session's working directory. Create the session with the returned `cwd` for it to work there.
- An archived workspace takes no new sessions. Its sessions stay.
- The setting `pico/workspaces/tools` is off by default. When on, the model gets the tools `workspace_create`, `workspace_list` and `workspace_patch` from the next start of pico.
