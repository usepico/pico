# @usepico/scratch

Gives each session a directory for temporary files, which the model uses instead of `/tmp`. The directory goes when the session is deleted, or when `prune` finds it archived for some days.

Part of the system prompt of a session. `…` is the plugin's data directory:

```
# Scratch directory
…/scratch/01KDVDNA006WS0A7AS7VS1T4TR
Put every temporary file in this directory, where you would otherwise use /tmp or another system temp directory: scripts you write to run once, … so save a file the user should keep somewhere else.
```

The session is archived. `prune` deletes the directories of sessions archived for 3 days or more:

```
2 days after archiving, prune { archivedForDays: 3 } → deleted 0; build.log exists
3 days after archiving, prune { archivedForDays: 3 } → deleted 1; build.log is gone
```

## How it behaves

- The directory is `data/@usepico/scratch/<session id>/` in pico's home folder. It is made when the session's next request goes out.
- `pico/scratch/prune` deletes the directories of sessions archived for the given days. It is no tool for a model.
- [pico/retention](../retention/README.md) calls it on a schedule that is off by default. An archived session's directory stays until you turn that on or call `prune`.
- Once a directory is picked for deletion it is deleted whole, also after an unarchive or when the call is stopped. A stopped call leaves the directories not picked yet.
- Every hour a sweep removes the directories of sessions that no longer exist, and what an interrupted removal left. It removes nothing else.

## Watch out

- A file the user should keep does not belong in the scratch directory.
