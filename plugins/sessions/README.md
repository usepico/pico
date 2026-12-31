# @usepico/sessions

Starts child sessions that work on a prompt in the background, sends them messages, and reports the final reply of each of their runs back to the parent as a job.

Owns: the hook `pico/sessions/spawned`, the sub-agent part of a child's system prompt, and the terms parent, child, root session and settled.

Rules for other plugins:

- A model starts and messages children with the tools of `pico/session-tools`. This plugin registers no tool.
- A handler of `pico/sessions/spawned` that sets up what a child needs before its first request, such as its limits, fails when it cannot: the spawn is then refused and no session exists.
- A child's job is named by the child's title, else by its id. `spawn` stores its `title` input, or the first line of its prompt, through `pico/titles` when that plugin is on; a title that cannot be stored never refuses the spawn.
- A client that shows how many sessions run or wait for the user reads `pico/sessions/attention`. `pico/loop/states` sends every session on each change, so a client on a slow network does not read it for the count.
