# @usepico/history

Searches what was said in every session: the messages users sent and the text the assistant wrote. The model uses the tools `history_search` and `history_read`. Other plugins call the same actions.

The model searches. Each match shows its session, the message's seq (`#4`, a number that counts across all sessions), the time, the sender and the text. `…` shortens the session ids:

```
history_search {"query": "backup"}
Matches 1-2 of 2, best first. history_read {session, around: seq} shows a match in its conversation.

01KDV…TS #4 2026-03-03T10:00:00+00:00 user from pico/server
Restore the backup into staging

01KDV…TR #1 2026-03-02T09:00:00+00:00 user from pico/server (this session)
The nightly backup fails with a timeout
```

`history_read` then shows a match with the messages around it.

## How it behaves

- Tool calls, tool results and thinking are not indexed. Only the text of replies and of inputs that are not notices is indexed.
- A notice is a message a plugin adds to a session for the model to read, such as a job's report.
- A session that is deleted leaves the index.
- Right after a start, results may miss messages that are still being indexed. The result says so.
- The model does not see these tools until it looks them up with `tool_search`.

## Watch out

- Every input that is not a notice is indexed as a user message, with its `from` as the sender. Text a plugin sends as an input is searchable. Send tool output as a notice to keep it out.
