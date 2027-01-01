# Links and paths

## Open a page

```ts
// Excerpt of a message handler of a feature, as in src/ui/directory.ts. `Layout` comes from "@usepico/ui/client".
$.run(
  Layout.open(FilePage, { path: "~/notes.md", line: { from: 12, to: 14 } }, { where: "beside" }),
);
```

`line` is optional. A plugin that opens a `FilePage` requires `FilesUiApi`, so that turning files-ui off turns that plugin off too. The `path` of a `FilePage` is absolute or starts with `~/`. A relative path gives a page that says it cannot read it.

## Which links the page claims

- A link whose href is a path opens a `FilePage`. It may end in a line suffix: `:12`, `:62-72` or `:12:5`. The column is ignored.
- It is claimed in the `final` stage of `pico/ui/links`, so a plugin that claims a form of its own in an earlier stage wins.
- A relative path in a link is resolved against a folder: the working folder of the session for a link in a reply, and the folder of the file for a link in a Markdown file. A mention has no such folder, so a relative path there is not claimed. `~/` and absolute paths need none.
- A link with another scheme, `tel:`, `sms:`, a bare `#part` or a leading `//` is not claimed.
- A file mention (`pico/files-tools/file` with an absolute id) opens the path as written, with no line.

## Paths

A link resolves a relative path before it opens the page, so the page gets an absolute path or one starting with `~/`. The daemon expands `~/`, and the path bar shows the expanded path. The page follows symbolic links.
