# @usepico/history

Searches what was said in every session: the messages users sent and the text the assistant wrote. The model uses the tools `history_search` and `history_read`. Other plugins call the same actions.

The model searches, then reads a match with the messages around it:

```
history_search {"query": "backup"}
Matches 1-2 of 2, best first. history_read {session, around: seq} shows a match in its conversation.

01KDVDNA006WS0A7AS7VS1T4TS #4 2026-03-03T10:00:00+00:00 user from pico/server
Restore the backup into staging

01KDVDNA006WS0A7AS7VS1T4TR #1 2026-03-02T09:00:00+00:00 user from pico/server (this session)
The nightly backup fails with a timeout

history_read {"session": "01KDVDNA006WS0A7AS7VS1T4TR", "around": 1, "window": 1}
2 messages around #1. More lie beyond them; a larger window, after or before shows them.

#1 2026-03-02T09:00:00+00:00 user from pico/server
The nightly backup fails with a timeout

#2 2026-03-02T09:01:00+00:00 assistant
The dump has no time limit; I set it to 10 minutes.
```

## How it behaves

- Tool calls, tool results and thinking are not indexed. Only input that is not a notice, and the text of replies.
- A session that is deleted leaves the index.
- Right after a start, results may miss messages that are still being indexed. The result says so.
- The tools are deferred: the model finds them with `tool_search`. The group is defined in `src/index.ts`.

## Watch out

- Every input that is not a notice is indexed as a user message, with its `from` as the sender. Text a plugin sends as an input is searchable. Send tool output as a notice to keep it out.
