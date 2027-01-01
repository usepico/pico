# The mention marker

A mention in a message is written as a link whose destination uses the scheme `mention:`:

```
[@login bug](mention:acme/tickets/ticket?id=42)
```

- The link text is `@` and the label. The type is `<plugin name>/<name>`, such as `acme/tickets/ticket`. The id is URL-encoded. In the label, `%`, `[`, `]`, `\`, carriage return and line feed are written as `%25`, `%5B`, `%5D`, `%5C`, `%0D` and `%0A`, and `parseMentions` decodes exactly those six codes.
- `writeMention({ label, type, id })` writes a marker and `parseMentions(text)` finds every marker in a text. Both are exported from `@usepico/mentions/api`.
- A plugin that gets a link destination that may be a mention, such as in the `pico/ui/links` hook, reads it with `readMention(href)`. It answers `{ type, id }`, or `undefined` for any other destination. Such a plugin has no parser of its own.
- Export the name of your mention type from your plugin's api, as `@usepico/transcript/api` exports `sessionMention`, so that other plugins write the type without copying it.
