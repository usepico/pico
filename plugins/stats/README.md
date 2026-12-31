# @usepico/stats

Keeps a record of what happened in pico: each session with its parent, inputs, runs, model requests and tool calls, for the sessions that exist and the ones deleted since. `report` adds up requests and their costs.

Two chats and one side request, reported by purpose. Input and output count tokens:

```
purpose  requests  input  output
aside           1     30       3
chat            2    300      30
```

## How it behaves

- pico/stats reads its sources when a report is asked and just before a session is deleted, not as events happen.
- `report` counts requests that got a reply, grouped by day, session, working directory, source, purpose or model. Failed requests are not counted.
- A record holds no message text, tool input or output, error message or title, and no path except a session's working directory.
- Records stay in `stats.db` after their session is deleted.
- A source is a plugin that offers its records to pico/stats, such as `pico/loop`. [Sources and completeness](docs/sources.md) has the rules for becoming one.

## Watch out

- A session deleted while pico/stats or one of its sources is off loses the records the database did not hold. The view `complete_since` says since when.
- The first report after pico/stats was off can take minutes. If it times out, call it again.
