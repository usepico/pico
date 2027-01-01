# @usepico/diff-ui

Draws the diff of a file, and shows a `.patch` or `.diff` file as diffs in the file page.

![A patch file in the file page, drawn as one diff with two added lines and one removed](docs/patch.png)

## How it behaves

- The file page offers the diff view for text files whose name ends in `.patch` or `.diff`, in any case.
- Each file of the patch is drawn with its path and the kind of change, its hunks and the line numbers.
- A file with no diff in it shows as text, with a note that says so.
- [`edit-ui`](../edit-ui/README.md) uses the same diff for the model's edits.

## Watch out

- The syntax color of a line comes from its own hunk, so it can be wrong inside a comment or string that began before the hunk.
- Code that draws a diff uses `DiffView`: [Draw a diff](docs/draw-a-diff.md).
