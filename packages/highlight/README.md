# @usepico/highlight

Splits code into runs of text with their syntax, and gives the CSS class that colors each syntax.

Owns: the syntaxes `keyword`, `string`, `comment`, `function`, `number`, `type`, `variable`, `punctuation`, `inserted` and `deleted` (the text of an added and of a removed line of a diff), and their colors, the theme's `--syntax-*` tokens; the language of a file name.

Rules for other plugins:

- Color code only through `syntaxClass`, so that every view shows a syntax in the same color.
- The runs of `highlight` joined give back the text it was given, byte for byte, so a view may draw them in place of the text.
- `slices` gives the runs of `highlight` a slice of the text at a time, so a view can give the main thread back between slices; with its `longestLine` argument a line over that length stays plain. Its runs cover the text up to `covered`; dispose it when the view goes away.
- `paint` colors the text of elements that are on the page, a unit at a time while it is near the view of its scroller, and puts every other unit back to plain text, so a page with a million characters holds spans only near the view. It colors a unit only once the text before it is tokenized, and tokenizes no text that has not been near the view. It keeps a selection and the text, and returns the function that stops it. Use it for text that may run to thousands of lines, such as a file or a patch; a short code block, such as a fence in a reply, is cheaper to draw with a span for each run of `highlight`.
- A language the library does not know, and `ansi`, give no runs: show the text as it is.
