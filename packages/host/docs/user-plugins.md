# User plugins

A user plugin is a folder in `<home>/user/plugins/`, or a link to one. The folder is a plugin when it has a `package.json`.

```json
{
  "name": "@me/when",
  "type": "module",
  "exports": { ".": "./src/index.ts", "./ui": "./src/ui.ts" }
}
```

- `name` is the package name. `exports` gives the `.ts` or `.tsx` file of `.` and, for a page half, of `./ui`.
- The plugin runs from source at the next start, unless `pico.toml`, a check below or a plugin it requires keeps it off. Its page half runs in pico's desktop windows and on the phone app, which gets the page that this start builds from pico.

## Names

- A plugin has a package name, in `package.json`, and a plugin name, in the `Plugin.api` of its code. The plugin name is `<scope>/<name>` in lowercase kebab, such as `me/when`.
- Two plugins with one package name are both off. So are two user plugins with one plugin name.
- A plugin with the package name of one of pico's own is always off.
- A plugin with the plugin name of one of pico's own is off, unless `pico.toml` sets `enabled = false` for pico's own. It is off also when pico's own is off by default.

## Packages

`effect` and `@usepico/*` come from the release, whatever the folder's `node_modules` holds. You install every other npm package in the folder. `usepico plugins install` does that for the packages a plugin's `package.json` lists. A start installs none.

Edit a plugin or run `usepico plugins install` while pico is stopped, or restart afterwards. A lazy `import()` in a running plugin loads the edited file or the installed package.

## What a start checks

Each start type-checks what the `exports` reach, with the release's options and not the folder's `tsconfig.json`. A plugin is off alone, both its halves, when:

- its own code has a type error. An error in an npm package, a linked one too, does not count.
- its page half does not build.

`usepico plugins check` runs the type check and the page build on the plugins that `pico.toml` leaves on. It runs no plugin and touches nothing a running pico uses. It keeps its files in `cache/check/<pid>/`, which it removes when it ends. The next check removes the folder of a check whose process is gone.

## Editors

pico writes `user/plugins/tsconfig.json` at each start. An editor that opens the folder then shows the start's errors at the same line and column, unless the folder has a `tsconfig.json` of its own. The editor also shows errors in files no export reaches and in the `.ts` files of an npm package. For an import of a module that pico's `effect` or packages lack, it has TypeScript's words, not pico's.

## A plugin that ends the daemon

A user plugin that ends the daemon is off alone, at the next normal start of the same version of pico, until the user starts pico again with `usepico restart`, with `usepico stop` and `usepico start`, or with `usepico update`. That covers `process.exit`, an error or rejection that nothing catches and whose stack names the plugin's folder, and a daemon killed or stuck while the plugin loads. `state/plugin-faults.json` records it.

In a restricted start, which a daemon started as `usepico daemon --restricted` is, no folder in `user/plugins/` is type-checked, imported or given a page half, and `pico.toml` is not read. Each folder is off for the reason of the restricted start. Each folder's `package.json` is still read, for its package name.
