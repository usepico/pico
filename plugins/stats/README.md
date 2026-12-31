# @usepico/stats

Keeps a record of what happened in pico: inputs, runs, model requests and tool calls, for the sessions that exist and the ones deleted since. `report` adds up requests and their costs.

Two chats and one aside request, reported by purpose. After a session is deleted while pico/stats is off, the next report updates `complete_since`, which says since when records may be missing:

```
report { by: ["purpose"] } → {"rows":[{"purpose":"aside","requests":1,"usage":{"input":30,"output":3,"cacheRead":0,"cacheWrite":0}},{"purpose":"chat","requests":2,"usage":{"input":300,"output":30,"cacheRead":0,"cacheWrite":0}}],"failed":[]}
complete_since: [{"kind":"input","since":null},{"kind":"request","since":null},{"kind":"run","since":null},{"kind":"session","since":null},{"kind":"tool","since":null}]
after a delete while pico/stats was off, complete_since: [{"kind":"input","since":5000},{"kind":"request","since":5000},{"kind":"run","since":5000},{"kind":"session","since":5000},{"kind":"tool","since":5000}]
```

## How it behaves

- `report` counts requests that got a reply, grouped by day, session, working directory, source, purpose or model. Failed requests are not counted.
- A record holds no message text, tool input or output, error message or title, and no path except a session's working directory.
- Records stay in `stats.db` after their session is deleted.
- Plugins that record something become sources. [Sources and completeness](docs/sources.md) has the rules for them.

## Watch out

- A session deleted while pico/stats or one of its sources is off loses the records the database did not hold. `complete_since` says since when.
- The first report after pico/stats was off can take minutes. If it times out, call it again.
