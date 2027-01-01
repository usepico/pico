# Links and paths

## Open a page

```ts
Layout.open(FilePage, { path: "~/notes.md", line: { from: 12, to: 14 } });
```

`line` is optional.

## Which links the page claims

- A link whose href is a path opens a `FilePage`. It may end in a line suffix: `:12`, `:62-72` or `:12:5`. The column is ignored.
- It is claimed in the `final` stage of `pico/ui/links`, so a plugin that claims a form of its own in an earlier stage wins.
- A relative path needs the folder the link is shown with, which is the folder the text's relative paths are read from, and none for a mention. `~/` and absolute paths do not.
- A link with another scheme, `tel:`, `sms:`, a bare `#part` or a leading `//` is not claimed.
- A file mention (`pico/files-tools/file` with an absolute id) opens the path as written, with no line.

## Paths

A path is absolute or starts with `~/`, which the daemon expands, or is relative to the folder of the link. The page shows it as given and follows symbolic links.
