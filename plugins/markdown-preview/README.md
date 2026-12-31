# @usepico/markdown-preview

Shows a `.md` or `.markdown` file in pico/files-ui's file page rendered by pico/markdown-ui, with the source one click away in the page's switcher.

Owns: the view `pico/markdown-preview/page` and the embed `pico/markdown-preview/picture` for the pictures in it, offered for text files whose name ends in `.md` or `.markdown`, in any case.

Rules for other plugins:

- The view is read only. A picture whose destination is a local path, read as a link's href is from the file's folder, shows in place through `pico/files-ui`'s `FilePicture` and follows its file on disk; one that cannot be drawn shows its alt text with the reason. Web pictures show as links and raw HTML, `<img>` too, as text, as in a reply.
- A relative link in the file opens from the file's own folder, as a path link of pico/files-ui.
- The preview does not mark lines.
- The view is offered at the default order, so it is shown before pico/files-ui's own text view, which stays in the switcher.
- pico/files-ui and pico/markdown-ui know nothing of this plugin. Turning pico/markdown-ui off turns it off, and the file opens as source. Turning pico/files-ui off removes the file page, so there is nothing to open it in.
