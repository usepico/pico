# @usepico/html

Lets the model show an HTML page in its reply. The page appears in the conversation with an Open button, and stays as it was when the reply was written.

The model writes the page to a file and names it in its reply. The reply's embed holds a reference to a copy:

```
reply   Here they are:
        ![Tides](/home/ana/tides.html)
embeds  [{"path":"/home/ana/tides.html","type":"pico/html/page","data":{"session":"…","hash":"aecf0694…","name":"tides.html"}}]

after tides.html changed to <h1>Changed</h1>, pico/html/read answers "<h1>Harbor tides</h1>"
```

## How it behaves

- Every request tells the model how to show a page. The text is the same each time, so the provider's prompt cache still works.
- Only `.html` and `.htm` files of text up to 1 MiB are copied. Any other path in a reply stays a link.
- Copies live in `<session>/<sha256>/<name>` under the plugin's data folder, and are deleted with the session.
- The page is drawn by [html-ui](../html-ui/README.md). Without it, or without files-ui, markdown-ui, ui or transcript, this plugin is off.

## Watch out

- What a page loads from the web loads again each time it is shown.
