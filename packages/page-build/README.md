# @usepico/page-build

Builds the page pico's windows and the phone app run, pico's front end and the page half of every plugin in one bundle for each shell with one effect, and keeps it in the home.

Owns: the term page half, the front end a plugin's `./ui` export names; `page/<id>/` in the home, with `page.json`, which lists its files by shell (`desktop` and `phone`), path, sha256 and size, and a directory for each shell that holds all that shell's `index.html` loads; `page/current.json`, the page and the plugins of the last start that became ready; the id of a page; what a shell's `src/shell.ts` exports; and the CSS a page half may have.

Rules for other packages:

- Only the holder of the home's `daemon.lock` builds or opens a page. A page never changes once it has its id: another start makes another one, and the page before stays for the windows that still have it.
- The id names what the page is made of: pico's version, the plugins in it, the file each `./ui` names, every file of the user's in it, `node_modules` included, and what each import leads to. An edit of a file no page half imports leaves it. A page during whose build one of its files was written has an id of its own, so the next start builds another.
- A user's plugin that cannot be in the page of either shell is left out of both and named with the reason. When the build dies or takes more than 10 seconds, the page is built without the user's plugins. Only pico's own part can fail a start.
- A page half runs in a browser: an import of a module built into Node, also through a package, or of a URL keeps the plugin out of the page. So does a call of a Bun macro. It may import CSS Modules, whose classes are scoped to the plugin, and no plain CSS.
- In a page `__dirname`, `import.meta.path` and their like are `"/"`, and `process.env.NODE_ENV` is `"production"`.
