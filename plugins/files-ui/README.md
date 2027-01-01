# @usepico/files-ui

Shows a file or a folder in a page, and follows the path as it changes on disk. Other plugins add views, such as [`markdown-preview`](../markdown-preview/README.md).

![A TypeScript file in the file page, with line 12 marked](docs/page.png)

## How it behaves

- A link to a path in a message, such as `src/billing.ts:12`, opens the page at that line. A file mention opens it with no line.
- The page shows the path above the view. When several views fit the file, a switcher picks one. The choice holds while the tab shows the same path and line, and is never stored.
- A link's path is absolute, starts with `~/` (pico expands it), or is relative. A link in a reply reads a relative path from the session's working folder; a mention has none. The page follows symbolic links.
- A file you viewed before shows at once from bytes this device kept. The page checks them with pico, and draws again only when they differ.
- A text can show a picture of a file in place with `FilePicture`. It follows the file, reads it only near the view, and says why when it cannot draw it. See [Write a view](docs/write-a-view.md#show-a-picture-in-a-text).
- Except on the phone, a file has an "Open in default app" button in the bar, and in the middle when no plugin shows it.
- A line under the bar says when the system showed the file in its folder instead.
- Typing `@` in the message field lists files in a Files group.

## Watch out

- A name with a colon and a number, such as `Makefile:12` or `acme:42`, is read as a file and a line. `acme:42` opens line 42 of a file called `acme`, or says the file is missing.
- A link with another scheme, `tel:`, `sms:`, a bare `#part` or a leading `//` does not open a page here.
- To open a page or add a view, read [Write a view](docs/write-a-view.md). The links it claims are in [Links and paths](docs/links-and-paths.md).
