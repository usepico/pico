# @usepico/workspaces

Groups sessions into workspaces, each a name and project folders, creates a directory for each session opened in one, or opened in none, which the caller may make the session's working directory, and tells the session's model the workspace.

Owns: the setting `pico/workspaces/tools`, which when `true` registers the `workspaces` tool group at the next start, and the term workspace.
