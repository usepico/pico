# @usepico/highlight

Splits code into runs of text with their syntax, and gives the CSS class that colors each syntax, so that every view shows code in the same colors.

```ts
console.log(JSON.stringify(highlight("typescript", "const a = 1;")));
console.log(languageOf("src/app.ts"), highlight("ansi", "x"));
```

```
[["const ","keyword"],["a ","variable"],["= ","punctuation"],["1","number"],[";","punctuation"]]
ts undefined
```

## How it behaves

- A run is the text and its syntax, or `undefined` for text with none. Syntaxes are `keyword`, `string`, `comment`, `function`, `number`, `type`, `variable`, `punctuation`, and `inserted` and `deleted` for the lines of a diff.
- `syntaxClass` gives the class of each syntax. It reads the theme's `--syntax-*` colors, except for `inserted` and `deleted`, which use `--success` and `--destructive`.
- `languageOf` gives the language of a file name, or `undefined` for plain text and a language the library does not know.
- `slices` highlights a large text a piece at a time. `paint` colors text that is already on a page. It draws colors only near the view. A source it opened is tokenized to its end.

## Watch out

- A language the library does not know, and `ansi`, give no runs. Show the text as it is.
- `paint` is for text that may run to thousands of lines. A short code block is cheaper to draw with a span for each run.
