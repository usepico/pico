# @usepico/files-ui

Shows a person a file or a folder in a page, and follows the path as it changes on disk, in views that other plugins offer.

Owns: the Feature `pico/files-ui/file-page`, which any plugin opens with `Layout.open(FilePage, { path, line? })`; the Feature `FileView(type)`, one view of a file, with props `{ file, line? }`; the hook `pico/files-ui/viewers`; the helpers `FilesUi.offer` and `FileViewer` (`text`, `directory` and `bytes`); the claim of path links and of file mentions (`pico/files-tools/file` with an absolute id) through `pico/ui/links`, which opens a path in a FilePage at its line, and a mention at the path as written, with no line; the actions `watch`, `list` and `read`; the source `pico/files-ui/files`, the group Files of the list that `@` opens in the message field; the views `pico/files-ui/directory`, `pico/files-ui/text` and `pico/files-ui/image`.

Rules for other plugins:

- A plugin that offers a view or opens a page requires `FilesUiApi`, so that turning pico/files-ui off turns it off too.
- A link whose href is a path, with an optional `:12`, `:62-72` or `:12:5` line suffix (the column is ignored), is claimed in the `final` stage of `pico/ui/links`, so a plugin that claims a form of its own in an earlier stage wins. A relative path needs the base the link is shown with, and `~/` and absolute paths do not; a link with another scheme, `tel:`, `sms:`, a bare `#part` or a leading `//` is not claimed. A name with a number, such as `Makefile:12` or `acme:42`, stays a path, so `acme:42` that no plugin claims opens a page that says the file is missing.
- A view reads a file only through `FileViewer.text`, `FileViewer.bytes` or `FileViewer.directory`, or through `read`, `watch` and `list` of this plugin. The page hands it a new `file` whenever the file changes, so a view that keys its reads on the file's path and version follows the disk. `FileViewer.bytes` gives the view the bytes and the `file` they were read from; it keeps them on screen while the next version loads and never shows another path's. A view that makes an object URL from them revokes it when the bytes change and when its tab closes.
- The built-in image view also draws a text file whose name ends in `.svg`, in an `<img>`, which runs no script and loads nothing from outside.
- A path is absolute or starts with `~/`, which the daemon expands. The page shows it as given and follows symbolic links.
- The page owns the path bar and the switcher; the area below belongs to the view, which keeps its own sorting and toggles.
- The choice in the switcher holds while the tab shows the path and line it was made on, also as the file changes, and is never stored.
- A view that holds a subscription of its own stops it while its tab is hidden, as `FileViewer.directory` does.
