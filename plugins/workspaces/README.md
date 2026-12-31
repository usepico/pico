# @usepico/workspaces

Groups sessions into workspaces, each a name and some project folders. The model is told the workspace of its session.

Creating a workspace, opening a session in it, and the lines the model then reads in its system prompt. `<workspace>` is the workspace's id and `…` the data directory:

```
create workspace "Harbor" with two project folders
  → id <workspace>
open a session in it
  → Opened, cwd …/workspaces/<workspace>/<session id>
then the model's system prompt has
Workspace: Harbor (<workspace>)
Projects: /work/harbor-api, /work/harbor-web
```

## How it behaves

- A session stays in the workspace it first opened in. A child session starts in its parent's workspace, unless that workspace is archived.
- `open` makes a directory for the session, also when the workspace is null, and answers it as `cwd`. The session's own working directory does not change: create the session with that `cwd` for it to work there.
- An archived workspace takes no new sessions. Its sessions stay.
- The setting `pico/workspaces/tools` is off by default. When on, the model gets the tools `workspace_create`, `workspace_list` and `workspace_patch` from the next start of pico.
