# @usepico/files-ui

Shows a file or a folder in a page, and follows the path as it changes on disk. Other plugins add views, such as [`markdown-preview`](../markdown-preview/README.md).

![A TypeScript file in the file page, with line 12 marked](docs/page.png)

## How it behaves

- A link to a path in a message, such as `src/billing.ts:12`, opens the page at that line. A mention opens it without one.
- The page shows the path above the view. When several views fit the file, a switcher picks one. The choice is not stored and holds for the same path and line.
- A link's path is absolute, starts with `~/` (pico expands it), or is relative. A link in a reply reads a relative path from the session's working folder; a mention has none. The page follows symbolic links.
- A text file over 1 MiB has Start and End buttons; End follows its end.
- A file you viewed before shows at once from bytes this device kept, and draws again only when pico finds them different.
- A text can show a file's picture in place with `FilePicture`, as [`markdown-preview`](../markdown-preview/README.md) does. See [Write a view](docs/write-a-view.md#show-a-picture-in-a-text).
- Except on the phone, a file has an "Open in default app" button in the bar, and in the middle when no plugin shows it.
- A line under the bar says when the file was shown in its folder.
- `@` in the message field lists files in a Files group.

## Watch out

- A name with a colon and a number, such as `Makefile:12` or `acme:42`, is read as a file and a line.
- A link with another scheme, `tel:`, `sms:`, a bare `#part` or a leading `//` does not open a page here.
- To open a page or add a view, read [Write a view](docs/write-a-view.md). The links it claims are in [Links and paths](docs/links-and-paths.md).
