# @usepico/scratch

Gives each session a directory for its temporary files and tells the model to use it instead of `/tmp`. The directory goes when the session is deleted, and some days after the session is archived.

Part of the system prompt of a session (`…` is the plugin's data directory), then the cleanup of a session archived for 2 days and for 3:

```
# Scratch directory
…/scratch/01KDVDNA006WS0A7AS7VS1T4TR
Put every temporary file in this directory, where you would otherwise use /tmp or another system temp directory: scripts you write to run once, … so save a file the user should keep somewhere else.
2 days after archiving, prune { archivedForDays: 3 } → {"deleted":0,"failed":0}; build.log exists: true
3 days after archiving, prune { archivedForDays: 3 } → {"deleted":1,"failed":0}; build.log exists: false
```

## How it behaves

- The directory is `<home>/data/@usepico/scratch/<session id>/`. It is made when the session's next request goes out.
- `pico/scratch/prune` deletes the directories of sessions archived for the given days. It is no tool for a model. `pico/retention` calls it when its automation runs.
- Once a directory is picked for deletion it is deleted whole, also after an unarchive or a Stop. A Stop leaves the directories not picked yet.
- Every hour a sweep removes the directories of sessions that no longer exist, and what an interrupted removal left. It removes nothing else.

## Watch out

- A file the user should keep does not belong in the scratch directory.
