# @usepico/fetch

Lets the model read a web page or file by its URL: a page as markdown, JSON indented, any other file as the server sent it.

The model gives `read` of [files-tools](../files-tools/README.md) a URL:

```
read  https://shop.example/hours
-> [https://shop.example/hours]
   1:# Opening hours
   2:
   3:We open at **9am** on weekdays.

read  https://shop.example/orders.json
-> [https://shop.example/orders.json]
   1:{
   2:  "day": "2026-03-14",
   3:  "orders": 12
   4:}
```

## How it behaves

- Only `http://` and `https://` addresses are its own. A download fails when it passes 10 MB, 30 seconds or 10 redirects.
- A page is cut to its main content. When that leaves out text, the first line says so and names a second file with the whole page.
- With `raw` the model gets the page as the server sent it.
- A file other than text is saved under the ending its Content-Type names. A reader of that format, such as one for PDFs, then reads it.
- Files stay until their session is deleted.

## Watch out

- No JavaScript runs, so text that a page builds in the browser is missing.
