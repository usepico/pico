# @usepico/fold

Keeps long conversations cheap for the model. Once a run is done, later requests keep only its messages and the last reply, and the model keeps what must last in a ledger.

In its first run the model wrote `ledger_write {"key": "status/daemon", "summary": "daemon runs build abc"}` and answered "Noted.". The request of the second run:

```
  user      Check the daemon
  assistant Noted.
  user      Which build runs?
  tail:
    [from pico/fold]
    <ledger>
    status/daemon #1 (…): daemon runs build abc
    </ledger>
```

The tool calls of the first run are gone. The entry is in the notice.

## How it behaves

- The model has `ledger_write`, `ledger_invalidate`, `ledger_search` and `ledger_read` in every request.
- You still see the whole conversation. Only the model's requests are shortened.
- The notice lists the ledger entries and ends each request, except the one that writes a compaction summary.
- Entries of all sessions can be searched and read. Terms are in [the ledger](docs/ledger.md).

## Watch out

- The model keeps only what its last reply says and the ledger holds. Details it left out are gone for later runs.
- A session's ledger entries are deleted with the session.
