# Pages

A page is what pico's windows and the phone app load: pico's front end and the page half of each plugin, built into one bundle for each shell. The shells are `desktop`, for the desktop windows, and `phone`, for the phone app. Their `src/shell.ts` files export what each page is built from, as `Shell` in `src/shell.ts` says.

## In the home

- `page/<id>/page.json` lists the files of each shell with path, sha256 and size, under `shells`. A directory for each shell holds everything that shell's `index.html` loads.
- A shell's `files` may hold bytes as well as paths. Its `code` holds the files of the shell's own program, in the same forms, and page.json lists them apart, under `code`: a page never loads them and no client is given them. The desktop shell brings its window code that way: `main.js`, `preload.cjs` and `package.json` in `page/<id>/desktop/`. The same window code must give the same bytes in any release.
- A reader that serves a shell's files, as `pico/daemon/page-file` and the desktop app do, serves only what `shells` lists. A page is whole only when the files of both lists are there.
- `page/current.json` holds the page and the plugins of the last start that became ready.
- The page before the current one stays, for the windows that still have it. Older pages are removed.

## Rules

- Only the holder of the home's `state/daemon.lock` builds or opens a page.
- A page never changes once it has its id. The same inputs give the same id, and a start reuses that page.
- The id names what the page is made of: pico's version, the plugins in it, the file each plugin's `./ui` export names, every file of the user's in it, `node_modules` included, and what each import leads to.
- An edit of a file that no page half imports leaves the id as it was.
- A page during whose build one of its files was written has an id of its own, so the next start builds another.
- A user plugin that cannot be in the page of either shell is left out of both and named with the reason.
- When the build dies or takes more than 10 seconds, the page is built without the user's plugins. If pico's own part fails, or the page folder cannot be written, the start fails.
- Installed apps read `page` from `page/current.json` and run `page/<id>/desktop/main.js`, and an installed app cannot be changed, so those names and that field stay.
