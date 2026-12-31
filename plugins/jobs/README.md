# @usepico/jobs

Keeps the work that plugins run in the background for a session, such as a long command. The model can list, wait for and cancel it, and gets a report when each job ends.

A plugin starts the job "bun test". The model calls `jobs` two seconds later, and the session gets a notice when the plugin finishes the job:

```
jobs
01KDVDP000000000000000000A  running  acme/worker "bun test"  running for 2s

notice the session gets
"bun test" done (acme/worker, job 01KDVDP000000000000000000A)
412 tests passed

jobs
01KDVDP000000000000000000A  done  acme/worker "bun test"  ran 2s
```

## How it behaves

- The tools are `jobs`, `wait` and `cancel`. `jobs` shows every running job and the 20 that ended last.
- A report reaches the session as a notice, a message a plugin adds for the model to read, not one you typed.
- A job has an owner, the plugin that started it. Only the owner ends it, except as Watch out says. [Running a job from a plugin](docs/running-a-job.md) has the calls.
- Archiving a session cancels its running jobs and keeps the records. Deleting it deletes its jobs and their reports.
- [shell](../shell/README.md) and [sessions](../sessions/README.md) report their background work as jobs.

## Watch out

- A job is cancelled by the owner's cancel action. If that action fails, pico/jobs ends the job as cancelled itself, and the work may still be running.
