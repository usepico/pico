# @usepico/compaction

Keeps a long conversation inside the model's context window by replacing its older part with a summary. You still see the whole conversation.

What the model is sent, before and after a compaction:

| Before                                                   | After                                                                                                                                                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **user** Move the billing service to Postgres            | **user** The conversation before this point is summarized below, and its messages are no longer shown. … `<summary>` Billing runs on Postgres. backup.sh makes the nightly backup. `</summary>` |
| **assistant** Done. All 14 tests pass.                   |                                                                                                                                                                                                 |
| **user** Add a nightly backup                            |                                                                                                                                                                                                 |
| **assistant** Added backup.sh.                           |                                                                                                                                                                                                 |
| _The next message:_ **user** Now restore one to check it | **user** Now restore one to check it                                                                                                                                                            |

## How it behaves

- It starts by itself once a request fills more than 75% of the window, or when a plugin asks for it.
- The session's own model writes the summary, while the run goes on.
- If the summary fails, the conversation stays as it was.
- [context-window-ui](../context-window-ui/README.md) shows the ring beside the model picker from that stream.
- The summary is stored as a `compaction` entry, described in [the entry](docs/entry.md).

## Watch out

- To show how full the window is, read the stream `pico/compaction/context`. Do not work out the 75% yourself.
