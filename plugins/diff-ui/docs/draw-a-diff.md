# Draw a diff

`DiffView` draws one file: its path, the label of its `change`, the hunks you pass and your `notes` below them. It owns the line numbers, signs, row colors and syntax colors, so a plugin draws no diff of its own.

A plugin that offers the diff of a file requires `DiffUiApi`, so that it is off when this plugin is.

## Hunks

A hunk is a list of rows with a sign and the line number to show. The gap between two hunks is drawn, and nothing else is.

The syntax is the language of `path`, tokenized for each hunk as its old side (context and removed lines) and its new side (context and added lines). A color can therefore be wrong inside a comment or string that began before the hunk.

## Height

- `height: "capped"`: the rows are at most 220 px high and scroll inside. The header and the notes stay outside.
- `height: "content"`: the rows are as high as they are and the page scrolls.

## Copying

A copy of a selection holds each row's sign and text and no line number.
