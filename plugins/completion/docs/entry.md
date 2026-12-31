# The completion entry

`pico/completion/run` writes one `completion` entry into the session for each request the provider answered, with a reply or an error. A model that `pico/models/check` refuses gets no request and no entry. The shape is `CompletionEntry` in `src/entry.ts`.

```json
{
  "purpose": "title",
  "model": { "provider": "anthropic", "model": "claude-fable-5" },
  "usage": { "input": 10, "output": 5, "cacheRead": 0, "cacheWrite": 0 },
  "startedAt": 1798754807890
}
```

- `purpose` is the word the caller gave, such as `title` or `aside`. Readers group entries by it.
- A reply has `usage`. A failed request has `error` in its place, the error the provider answered.
- `pico/completion/requests` is a source of `pico/stats`. It answers one record for each completion entry. A failed one has its error's tag and no usage.

## Reading a session's entries

A plugin that shows a session's entries, or sends them to a model, leaves `completion` entries out. They record what a request cost, and are no part of the conversation.

## Refusing tool calls

`runRefusingTools` of `@usepico/completion/api` sends a request. When the reply holds a tool call, it answers every call as refused with the caller's text and sends the request once more; otherwise it returns that reply. A caller that wants no tool call to run uses it.
