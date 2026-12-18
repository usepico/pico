# @usepico/workspaces

Groups sessions into workspaces, each a name and project folders, gives each session in one a working directory, and tells its model the workspace.

Owns: the `workspaces` and `sessions` tables in `workspaces.db`, the setting `tools`, which when `true` exposes the `workspaces` tool group, and the term workspace.
