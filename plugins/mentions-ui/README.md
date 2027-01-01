# @usepico/mentions-ui

Opens a list when you type `@` in the message field, and turns the item you pick into a chip.

![The list with a Skills group and a Files group above the message field](docs/groups.png)

## How it behaves

- The list has one group for each kind of thing you can mention. The Skills group here comes from [`skills-ui`](../skills-ui/README.md).
- While another group has rows, has not answered or has failed, a group shows its first 5. A group alone shows all of its rows. Up from the first row goes to the last.
- `@` opens the list at a line start, after white space or opening punctuation, and after a chip. It also opens after a Han, Hiragana, Katakana or Hangul character, and after full-width or CJK punctuation such as `，`, `：`, `．` and `・`.
- After a letter, a digit or closing ASCII punctuation such as `)` it stays closed.
- A group that fails or answers late does not stop the others. A group that answers later joins the list.

## Watch out

- With mentions-ui off, `@` is a plain character. The chips that drafts and messages already hold still draw.
- A plugin adds a group through the `sources` hook. The hook's description in [src/api.ts](src/api.ts) holds the rules, including what the daemon half must expand.
