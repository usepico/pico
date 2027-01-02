# Write a view

A view draws one file or folder in the page. The page owns the path bar, the switcher and the button that opens the file in the system's default app. The area below belongs to the view, which keeps its own sorting and toggles.

## Offer it

1. Require `FilesUiApi` in your daemon plugin, so that turning `pico/files-ui` off turns your plugin off too.
2. Provide `FileView(type)` in the `features` of your UI plugin, with a type under your plugin's name. It gets `{ file, line? }`.
3. Offer it with `FilesUi.offer(type, when, { order?, lines? })`. The order and the other rules of the hook `pico/files-ui/viewers` are in its description in [src/api.ts](../src/api.ts).

[markdown-preview](../../markdown-preview/src/ui.ts) is a small example.

## Read the file

Read only through `FileViewer.text`, `FileViewer.bytes` or `FileViewer.directory`, or through `read`, `watch` and `list` of this plugin.

`FileViewer.text` and `FileViewer.bytes`:

- show at once the bytes this device kept from the last time the file was viewed, and check them with pico by content hash. They draw again only when the bytes differ.
- show one line below the view when the content is not confirmed, also when pico stops while the page is open. A view adds no such notice and needs no `Copies` of its own.
- keep the bytes under this plugin's name, so deleting a path's copies reaches those of every view. A file that is missing or unreadable loses its kept bytes.

The page hands a view a new `file` whenever the file changes. A view that keys its reads on the file's path and version follows the disk.

## Draw from bytes

`FileViewer.bytes` gives the view the bytes, their content `hash` and the current `file`.

- Key your drawing on `hash`, since the kept bytes may be those of another version than `file`'s.
- Keep the bytes on screen while the next version loads, and never show another path's.
- When you make an object URL from them, revoke it when the bytes change and when the tab closes.

## Keep the reader's place

The element around a `FileViewer.text` view scrolls, and the tab keeps how far its reader scrolled it for each view and file, with the block in view. A view writes no code for it, and keeps its blocks as children of one element, in reading order, so that the place survives content that loads above it.

A view that scrolls inside itself, as a frame does, reads `top`, the pixels its reader left it at, and starts there. Each time it scrolls, it calls `Scrolled.emit(element, top)` from `@usepico/files-ui/api` on one of its elements, and sends none for its own restore.

A view drawn from bytes keeps its place in a form of its own when pixels do not say it, such as a page and the part of it above the view. `OwnPlace.of(viewer, file.path)` from `@usepico/files-ui/api` gives it `last`, the JSON value it kept for this tab or `null`, and `keep`. `viewer` comes with the bytes. Decode `last` with a schema of your own.

## Subscriptions

A view that holds a subscription of its own stops it while its tab is hidden, as `FileViewer.directory` does.

## Show a picture in a text

`FilePicture` is phrasing content for a text that shows a picture of a file, with props `{ path, alt, inLink }`. `path` is absolute or starts with `~/`. Set `inLink` when the picture stands inside a link.

- It follows the file while shown and reads the bytes only near the scroller's view.
- It shows the alt text, or the file's name when the alt text is empty, with the reason when it cannot draw the file.
- It keeps the room of the picture while it loads, from the `dimensions` of the file's description, `{ width, height }` as a viewer lays it out. The description has them when the first bytes tell the size.
