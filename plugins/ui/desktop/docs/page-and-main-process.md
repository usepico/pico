# The page and the main process

## Where the page comes from

The app holds no page. The main process serves the one that `page/current.json` of the home names, and the files of each page under its id.

- At each connection the window asks `pico/daemon/plugins`, before it runs a plugin. When pico has another page, the window writes its drafts and its layout and opens that page in its own place.
- Without pico, the window runs the plugins that `page/current.json` says were on.
- The window finds pico/server through the `server.json` of its home, which the main process serves by a route of the app's scheme. What it stores for each home goes under that home's keys in the device database.

## What a page may ask of the main process

- Except the page's files and the routes of the app's scheme, such as `server.json` and `current.json`, everything goes through `src/main/preload.ts`, which no frame in the page gets.
- A request to open a file is judged by the main process. It opens the real path of a regular file in the system's default app, and shows a file the system could run, judged by its mode, name or first bytes, in its folder instead.
- A route of the app's scheme answers every frame, and cannot tell which one asked.
- The window never leaves its page or opens a window of its own. A frame of the page asks the main process for nothing: any frame but the page itself is answered no to a permission, and the app's scheme is not CORS enabled, so a frame cannot read `server.json` or any other file the main process serves.
- A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise.
- The window loads an image only from a `blob:` URL, never from the web.

## For people who change the app

- Only this package uses `electron` and `dockview`.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `@usepico/ui-page/api`.
- `src/shell.ts` builds the window's page at each start of pico. The fonts Onest and Geist Mono, with their licence texts, come with the `@fontsource-variable` packages.
- `scripts/package-app.ts` makes the app the release installs as `<home>/app/pico.app`, or `<home>\app\pico.exe` on Windows.
