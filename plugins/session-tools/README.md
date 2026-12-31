# @usepico/session-tools

Lets the model start child sessions to work on a task and send them messages. Each child runs as a [job](../jobs/README.md), background work of the parent, and its report comes back to the model as a notice.

```
session_spawn  prompt: Find where the login timeout is set.
               title: Find the login timeout
               cwd: /home/ana/shop
→ Started session …. Its report arrives as a notice when it finishes.

the child's first message: "[from pico/sessions]\nFind where the login timeout is set."

the notice that reaches the parent:
[from pico/jobs]
  "Find the login timeout" done (pico/sessions, job …)
  Session … finished 1 run since its last report.
  Run 1 final reply:
  It is set in auth.ts.
```

## How it behaves

- `session_spawn` and `session_send` are in every model request.
- A child starts with none of its parent's context, so the prompt is its whole brief.
- With a `profile`, the child never gets a tool or plugin its parent's profile denies. This needs [pico/profiles](../profiles/README.md): without it, a call with a profile is refused and one without still starts the child.
- The title is stored by [pico/titles](../titles/README.md), which names the job. Without it the child has no title and the job is named by its id.

## Watch out

- A profile rule names these tools by their actions, `pico/session-tools/spawn` and `pico/session-tools/send`. A rule for `pico/sessions/spawn` or `pico/sessions/*` does not match them.
- A script or plugin that starts a child calls `pico/sessions/spawn`, not these actions.
