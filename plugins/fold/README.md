# @usepico/fold

Keeps long conversations cheap for the model. Once a run is done, later requests keep only its messages and its last reply that has text, and the model keeps what must last in notes of its own, the ledger.

The model writes a ledger entry in its first run, and its second request holds what is left:

```
first run:
  the model calls  ledger_write {"key":"status/daemon","summary":"daemon runs build abc"}
  the model answers Noted.

the request of the second run:
  user      Check the daemon
  assistant Noted.
  user      Which build runs?
  after the messages, the notice:
    [from pico/fold]
    <ledger>
    status/daemon #1 (…): daemon runs build abc
    </ledger>
```

The tool calls of the first run are gone. The notice is how the ledger reaches the model.

## How it behaves

- The model has `ledger_write`, `ledger_invalidate`, `ledger_search` and `ledger_read` in every request.
- You still see the whole conversation. Only the model's requests are shortened.
- The notice lists the current ledger entries of this session. It ends each request, unless the ledger is empty or the request is the one that [compaction](../compaction/README.md) sends to summarize a conversation.
- `ledger_search` finds the current entries of every session, not an overwritten version, which `ledger_read` still reads by its number. Terms are in [the ledger](docs/ledger.md).

## Watch out

- For later runs the model keeps your messages, its last reply with text of each run, and the ledger. Details it left out of them are gone.
- A session's ledger entries are deleted with the session.
