# @usepico/sessions

Starts child sessions that work on a prompt in the background, and sends them messages. The final reply of each of a child's runs comes back to its parent session as a report.

A parent session spawns a child. `<child>` is the child's session id:

```
spawn  prompt: Count the TODO comments in src/
       title:  Count TODOs
→ Spawned, session <child>

When the child finishes, its parent gets a notice:
  "Count TODOs" done (pico/sessions, job 01KDV…)
  Session <child> finished 1 run since its last report.
  Run 1 final reply:
  There are 7 TODO comments in src/.
```

## How it behaves

- A child's parent is the session that started it. A session with no parent is a root session.
- The child works with the parent's model unless `spawn` names one. Its tools are limited by every [profile](../profiles/README.md) the parent was under.
- The report is a job of [pico/jobs](../jobs/README.md), named by the child's title, else by its id. A message to a busy child is read at its next model call.
- The model starts and messages children with the tools of [session-tools](../session-tools/README.md). This plugin registers no tool.
- A child's system prompt has a sub-agent part that tells it to write its replies as reports.

## Watch out

- A handler of the hook `pico/sessions/spawned` that sets up what a child needs, such as its limits, must fail when it cannot. The spawn is then refused and no session exists.
