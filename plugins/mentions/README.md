# @usepico/mentions

Shows the model each mention in your message as a readable `@name` and a short `<mention>` block after the message. Your message is stored as you wrote it.

A plugin `acme/tickets` answers the mention type `acme/tickets/ticket`:

```ts
Hooks.on(
  MentionsApi.hooks.expand,
  (items) =>
    Effect.succeed(
      items.map((item) =>
        item.type === "acme/tickets/ticket"
          ? { ...item, text: `https://tickets.example/t/${item.id}` }
          : item,
      ),
    ),
  { stage: "extend" },
);
```

```
stored:
Is [@login bug](mention:acme/tickets/ticket?id=42) fixed?

the model reads:
Is @login bug fixed?

<mention name="@login bug" type="acme/tickets/ticket">
https://tickets.example/t/42
</mention>
```

## How it behaves

- A mention type is `<plugin name>/<name>`, and its plugin owns it. Only that plugin's handlers of `pico/mentions/expand` run for it.
- Each model request expands the markers of your messages again and stores nothing. A type must answer from its marker alone.
- A marker stays as written when its plugin is off for the session or gives no answer. A notice is not expanded at all.
- Answer with a short reference, such as an absolute path, never the content.
- Without pico/mentions, markers reach the model as written. A plugin that handles `expand` needs no `requires` entry for it.
- [The marker](docs/marker.md) has its format and the functions that read and write it.
