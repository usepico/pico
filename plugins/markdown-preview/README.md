# @usepico/markdown-preview

Shows a Markdown file as formatted text when you open it, with its source one click away.

![A release notes file drawn as a heading, a list and a table, with a switcher for the source](docs/page.png)

## How it behaves

- It applies to text files whose name ends in `.md` or `.markdown`, in any case.
- The switcher above the file offers this preview and the plain text view of [`files-ui`](../files-ui/README.md). The preview comes first.
- A relative link in the file opens from the file's own folder.
- A picture of a local file shows in place and follows the file on disk. One that cannot be drawn shows its alt text with the reason. Web pictures show as links with their alt text, or their address when they have none. Raw HTML shows as text.
- The preview is read only.

## Watch out

- A link that names a line, such as `release.md:12`, opens the source, because the preview marks no lines.
- With [`markdown-ui`](../markdown-ui/README.md) off, this plugin is off too, and the file opens as source. With `files-ui` off there is no file page to open it in.
