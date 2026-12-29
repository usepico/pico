# @usepico/files-ui

Shows a person a file or a folder in a page, and follows the path as it changes on disk, in views that other plugins offer.

Owns: the Feature `pico/files-ui/file-page`, which any plugin opens with `Layout.open(FilePage, { path, line? })`; the Feature `FileView(type)`, one view of a file, with props `{ file, line? }`; the hook `pico/files-ui/viewers`; the helpers `FilesUi.offer` and `FileViewer`; the actions `watch`, `list` and `read`; the views `pico/files-ui/directory`, `pico/files-ui/text` and `pico/files-ui/image`.

Rules for other plugins:

- A plugin that offers a view or opens a page requires `FilesUiApi`, so that turning pico/files-ui off turns it off too.
- A view reads a file only through `FileViewer.text` or `FileViewer.directory`, or through `read`, `watch` and `list` of this plugin. The page hands it a new `file` whenever the file changes, so a view that keys its reads on the file's path, mtime and size follows the disk.
- A path is absolute or starts with `~/`, which the daemon expands. The page shows it as given and follows symbolic links.
- The page owns the path bar and the switcher; the area below belongs to the view, which keeps its own sorting and toggles.
- The choice in the switcher lasts for its tab and is never stored.
- A view that holds a subscription of its own stops it while its tab is hidden, as `FileViewer.directory` does.
