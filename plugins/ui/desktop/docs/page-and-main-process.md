# The page and the main process

## Where the page comes from

The app holds no page. The main process serves the one that `page/current.json` of the home names, and the files of each page under its id.

- At each connection the window asks `pico/daemon/plugins`, before it runs a plugin. When pico has another page, the window writes its drafts and its layout and opens that page in its own place.
- Without pico, the window runs the plugins that `page/current.json` says were on.
- The window finds pico/server through the `server.json` of its home, which the main process serves by a route of the app's scheme. What it stores for each home goes under that home's keys in the device database.
- The window is a `BaseWindow` that holds one `WebContentsView` for each host visited since the start, and above them the view of the app's own page. `openHomeView` in `src/main/home-view.ts` makes everything that belongs to one home from the home alone: the view's session partition, the scheme handler, the permission and WebSocket rules and the bridge handlers. The partition is named by a hash of the string that keys the home in the device database, so two homes never share storage, and the app started with no home has a partition no home can get. `src/main/hosts/host-views.ts` owns the views and shows one at a time: [Hosts](hosts.md).

## Where the window's code comes from

The code of the window, its `main.js` and the `preload.cjs` of its page, is part of the page: each start of pico writes the three of them to `page/<id>/desktop/`, with a `package.json` of `{"type":"module"}` beside them, since Node otherwise takes `main.js` for CommonJS when a `package.json` above the home says so. page.json lists these three files under `code`, apart from the page's own files, so neither the main process nor `pico/daemon/page` serves them to a page or a client. `pico.app` holds only a loader and a copy of the same three files in `window/`.

- The loader runs `page/<id>/desktop/main.js` for the page `page/current.json` names, as the home of `--home` or `PICO_HOME` has it. It accepts only a page id there. It runs the copy when the home has no page, and when the page's `main.js` is missing, does not load, or throws when called.
- A `main.js` exports one function, which throws before it registers anything with Electron when its own files cannot be read, so that the copy can. The loader calls it with `{ dir, failed? }`: the folder of the `main.js`, and for the copy, the id of the page whose code did not load. It does not wait for what the function returns, since Electron is ready only after the loader has finished.
- The loader writes each failure to `<home>/logs/window.log` as time, page id and reason, and to stderr. A log that cannot be written does not stop the window. Window code that fails after it was called is not replaced.
- A window that loads or reloads the page of the loader's home finds out whether the page's window code is the one running, by hashing the `main.js`, `preload.cjs` and `layer-preload.cjs` in the page's folder, not by what `page.json` lists. If not, it quits and the app starts again with the same arguments and one more, `--pico-relaunched`, and the window keeps its place, tabs and drafts as at any quit. Only the page of the home the loader used can do this: a page of another host never runs its window code, and starts nothing again. The copy hashes the files of the page that failed when it starts, and does not start again for a page whose files hold that same code, so the app does not start over and over. A page whose code differs from it is tried, also one repaired under the same id.
- The window runs its preload script from a copy in its user data folder, named by the script's hash, since a window reads it again at each reload and the page folder is removed two starts later.

## What a page may ask of the main process

- Except the page's files and the routes of the app's scheme, such as `server.json` and `current.json`, everything goes through `src/main/preload.ts`, which no frame in the page gets.
- A request to open a file is judged by the main process. It opens the real path of a regular file in the system's default app, and shows a file the system could run, judged by its mode, name or first bytes, in its folder instead.
- A route of the app's scheme answers every frame, and cannot tell which one asked.
- The page may open a WebSocket only to the port that the `server.json` of its home names when it asks, which can change when pico restarts. A frame of the page with the page's own origin, such as an empty iframe it appends, and a worker of the page are held to the same port. The rule leaves a frame the page sandboxed, and a worker of that frame, alone: `frame.html` is served without the page's CSP, so such a frame may open a WebSocket to any host, and a page can load its own `frame.html` and connect from there. A request that names no frame is judged as the page's.
- The window never leaves its page or opens a window of its own. A frame of the page asks the main process for nothing: any frame but the page itself is answered no to a permission, and the app's scheme is not CORS enabled, so a frame cannot read `server.json` or any other file the main process serves.
- A URL a page opens in a new window, such as an `<a target="_blank">` link, opens in the system's browser or mail app when its scheme is http, https or mailto, and nowhere otherwise.
- The window loads an image only from a `blob:` URL, never from the web.

## For people who change the app

- Only this package uses `electron` and `dockview`.
- Views under `src/page/view/` reach pico/server and the device database only through the queries and commands in `@usepico/ui-page/api`.
- `src/shell.ts` builds the window's page at each start of pico. The fonts Onest and Geist Mono, with their licence texts, come with the `@fontsource-variable` packages.
- `scripts/package-app.ts` makes the app the release installs as `<home>/app/pico.app`, or `<home>\app\pico.exe` on Windows.
