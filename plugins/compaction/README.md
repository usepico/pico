# @usepico/compaction

Keeps a long conversation inside the model's context window by replacing its older part with a summary. You still see the whole conversation.

What the model is sent, before and after a compaction:

```
Before
  user       Move the billing service to Postgres
  assistant  Done. All 14 tests pass.
  user       Add a nightly backup
  assistant  Added backup.sh.
  user       Now restore one to check it

After
  user       The conversation before this point is summarized below, and its messages are no longer shown. …
             <summary>
             Billing runs on Postgres. backup.sh makes the nightly backup.
             </summary>
  user       Now restore one to check it
```

## How it behaves

- When a reply used more than 75% of the window, it compacts as the next request goes out. A plugin can also ask for it.
- The session's own model writes the summary, while the model keeps working.
- If the summary fails, the conversation stays as it was.
- [context-window-ui](../context-window-ui/README.md) shows how full the window is, as a ring beside the model picker.
- The summary is stored as a `compaction` entry, described in [the entry](docs/entry.md).

## Watch out

- After a compaction the model has only the summary. Details it left out are gone for the model, though you still see them.
- To show how full the window is, read the stream `pico/compaction/context`. Do not work out the 75% yourself.
