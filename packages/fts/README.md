# @usepico/fts

Makes text searchable in a SQLite FTS5 table, Chinese, Japanese and Korean included, and finds where a search matched in a text.

```ts
const db = new Database(":memory:");
db.run("CREATE VIRTUAL TABLE notes USING fts5(text)");
for (const text of ["今日は晴れ", "Café au lait"])
  db.query("INSERT INTO notes (text) VALUES (?)").run(indexedText(text));
const hits = (query: string) =>
  db.query("SELECT rowid FROM notes WHERE notes MATCH ?").all(matchQuery(termsOf(query)));
console.log(JSON.stringify([hits("晴れ"), hits("caf")]));
console.log(JSON.stringify(spansOf("Café au lait", termsOf("caf"))));
```

```
[[{"rowid":1}],[{"rowid":2}]]
[[[0,4]]]
```

## How it behaves

- `indexedText` splits a text into the words FTS5 stores. Every CJK character is a word of its own.
- `termsOf` splits a query at spaces into terms, and `matchQuery` joins them with `AND`. A term that ends in a word other than a CJK character matches as a prefix: `caf` finds `Café`.
- `spansOf` answers, for each term, the `[start, end]` places in the text where it matched, for highlighting.
- `start` is the string index of the first character and `end` the index after the last. `text.slice(start, end)` is the matched text: `Café` for `caf`, and `foo-bar`, two words, for the term `foo-bar`.

## Watch out

- Index a text only as `indexedText` gives it, search only with `matchQuery`, and use an FTS5 table with the default tokenizer. Text indexed any other way matches CJK text and marks differently.
