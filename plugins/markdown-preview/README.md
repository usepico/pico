# @usepico/markdown-preview

Shows a `.md` or `.markdown` file in pico/files-ui's file page rendered by pico/markdown-ui, with the source one click away in the page's switcher.

Owns: the view `pico/markdown-preview/page`, offered for text files whose name ends in `.md` or `.markdown`, in any case.

Rules for other plugins:

- The view is read only. Local images show as links and raw HTML as text, as in a reply.
- A relative link in the file opens from the file's own folder, as a path link of pico/files-ui.
- The preview does not mark lines.
- The view is offered at the default order, so it is shown before pico/files-ui's own text view, which stays in the switcher.
- pico/files-ui and pico/markdown-ui know nothing of this plugin. Turning pico/markdown-ui off turns it off, and the file opens as source. Turning pico/files-ui off removes the file page, so there is nothing to open it in.
