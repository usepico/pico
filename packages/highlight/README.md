# @usepico/highlight

Splits code into runs of text with their syntax, and gives the CSS class that colors each syntax.

Owns: the syntaxes `keyword`, `string`, `comment`, `function`, `number`, `type`, `variable` and `punctuation`, and their colors, the theme's `--syntax-*` tokens; the language of a file name.

Rules for other plugins:

- Color code only through `syntaxClass`, so that every view shows a syntax in the same color.
- The runs of `highlight` joined give back the text it was given, byte for byte, so a view may draw them in place of the text.
- `slices` gives the runs of `highlight` a slice of the text at a time, so a view can give the main thread back between slices; with its `longestLine` argument a line over that length stays plain. Its runs cover the text up to `covered`; dispose it when the view goes away.
- A language the library does not know, and `ansi`, give no runs: show the text as it is.
