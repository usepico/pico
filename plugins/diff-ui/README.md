# @usepico/diff-ui

Draws a diff of a file, and shows a `.patch` or `.diff` file as diffs in the file page.

Owns: the Feature `DiffView`, which other plugins render, and the view `pico/diff-ui/patch`, offered for text files whose name ends in `.patch` or `.diff`, in any case.

Rules for other plugins:

- `DiffView` draws one file: its path, the label of its `change`, the hunks you pass and your `notes` below them. It owns the line numbers, signs, row colors and syntax colors, so a plugin draws no diff of its own. The syntax is the language of `path`, tokenized for each hunk as its old side (context and removed lines) and its new side (context and added lines), so a color can be wrong inside a comment or string that began before the hunk.
- A hunk is a list of rows with a sign and the line number to show; the gap between two hunks is drawn, and nothing else is. Parse once per text and pass the same `hunks` array on a re-render: the rows are built again when the array changes.
- With `height: "capped"` the diff is at most 220 px high and scrolls inside; with `"content"` it is as high as its rows and the page scrolls.
- A copy of a selection holds each row's sign and text and no line number.
- A plugin that offers the diff of a file requires `DiffUiApi`, so that it is off when this plugin is.
