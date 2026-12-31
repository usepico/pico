# @usepico/completion

Lets a plugin ask the session's model for one reply, such as a title or a side question, and records what the reply used, so that the session's usage counts it.

A plugin's action handler, given a `session`, calls it:

```ts
Effect.gen(function* () {
  const reply = yield* Actions.call(CompletionApi.actions.run, {
    session,
    purpose: "title",
    model: { provider: "anthropic", model: "claude-fable-5" },
    messages: [{ role: "user", parts: [{ type: "text", text: "Name this chat in three words." }] }],
  });
  return reply;
});
```

`reply` is the answer, and the session gets an entry:

```
reply → {"_tag":"Reply","model":{"provider":"anthropic","model":"claude-fable-5"},"content":[{"type":"text","text":"Printer offline fix"}],"stop":"end","usage":{"input":10,"output":5,"cacheRead":0,"cacheWrite":0}}
entry → completion {"purpose":"title","model":{"provider":"anthropic","model":"claude-fable-5"},"usage":{"input":10,"output":5,"cacheRead":0,"cacheWrite":0},"startedAt":"…"}
```

## How it behaves

- A call sends at most one request and never retries. For a request the provider answered, with a reply or an error, it writes one `completion` entry, described in [the entry](docs/entry.md). A refused model sends none and writes none.
- It keeps no conversation. To go on, send the messages again with each call.
- A tool call in the reply does not run.

## Watch out

- Send a request for a session with `pico/completion/run`, not `pico/models/reply`, or the session records nothing. Only `pico/loop` sends its own.
- Leave `completion` entries out of what you show or send to a model.
