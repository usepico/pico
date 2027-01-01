# Page halves

A page half is the front end that a plugin's `./ui` export names. It runs in a browser, in pico's desktop windows and on the phone app.

- An import with a `node:` or `bun:` name keeps the plugin out of the page. So does one of a URL, and one made by an npm package the page half imports.
- A call of a Bun macro keeps the plugin out of the page.
- A page half may import CSS Modules, named `*.module.css`, whose classes are scoped to the plugin. It may not import plain CSS, which would style all of pico. A color in a CSS Module is written as a variable such as `var(--foreground)`, as `color-mix()` of variables, or as `transparent` or `currentColor`. A color value such as `red` or `#f00` keeps the plugin out of the page (measured with both).
- `__dirname`, `import.meta.path` and their like are `"/"`, and `process.env.NODE_ENV` is `"production"`.

A plugin that stays out of the page is off, and `usepico plugins check` and a start say why.
