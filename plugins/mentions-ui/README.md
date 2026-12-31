# @usepico/mentions-ui

Opens a list in the message field when the user types @, and turns the item the user picks into a chip.

Owns: the term source, a group of that list that a plugin provides with `MentionSource(type).toLayer({ search })`, the hook `pico/mentions-ui/sources`, which lists the groups in the order they show, and the popup `pico/mentions-ui/popup`, which it adds to `pico/composer-ui/popups`.

Rules for other plugins:

- A plugin adds a group by adding `{ type, title }` to the hook, with a type under its own plugin name, and providing the source of that type. An item becomes the marker `writeMention` writes for its mention type and id, so the daemon half of that plugin expands the type in `pico/mentions/expand`.
- The list shows each group by its `order`, then the hook's order, and caps a group at 5 rows while another group has rows or has not answered; a group alone shows all it sent, and Up from the first row goes to the last.
- `@` opens the list at a line start, after white space, after opening punctuation, a Han, Hiragana, Katakana or Hangul character, full-width or CJK punctuation such as `，`, `：`, `．` and `・`, and after a chip. It stays closed after a letter, a digit or closing ASCII punctuation such as `)`.
- A source that fails, throws, sends a bad item or answers late costs its own group a line or its rows and leaves the others working. The first list comes when every group has answered or 100 ms after the first group with a row, whichever is first; later lists keep the row the user has highlighted.
- A source gets `where.workspace` null for a session in no workspace, and for a draft that has not chosen one or chose No workspace.
- With this plugin off, `@` is a plain character, and the chips that drafts and rows hold still draw.
