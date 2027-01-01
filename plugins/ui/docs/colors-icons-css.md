# Colors, icons and CSS

A page half styles itself so that a theme plugin can restyle every plugin at once.

## CSS

Style your elements with CSS Modules. Import `*.module.css` files from your `./ui`. The build scopes their classes to your plugin. A plain `.css` import is not allowed, and a color written as `red` or `#f00` keeps the plugin out of the page: write `var(--foreground)`, `color-mix()` of variables, `transparent` or `currentColor`.

Import the file as `styles` and put a class on an element with `.class`:

```ts
import styles from "./card.module.css";

// in a view
h.div.class(styles.card).children("Hello");
```

`card.module.css` holds:

```css
.card {
  background: var(--card);
  color: var(--card-foreground);
  border-radius: var(--radius);
  box-shadow: 0 12px 36px -8px var(--shadow);
}
```

## Colors

Take every color from a theme token, so that a handler of the `Theme` hook restyles all plugins.

- The tokens a page needs most: `--foreground` and `--background` for text and a Panel, `--card` and `--card-foreground` for a raised block, `--muted` and `--muted-foreground` for quiet text, `--border`, `--primary` for the main action and `--primary-foreground` for text on it, and `--destructive`.
- A floating layer's shadow comes from `--shadow`. A modal's backdrop comes from `--overlay`.
- `--sidebar` is the canvas behind the Panels, `--background` is the color of a Panel, and a Panel's corners are `--radius` plus 4px.
- The description of the hook in [src/theme.ts](../src/theme.ts) lists every token, and says how a plugin adds a token of its own and how the window stores the tokens.
- On the phone, the root page of a host has `--pico-bar-room`, the height of the app's bar, while the app has a bar. It is unset on every other page, so write `var(--pico-bar-room, 0px)`.

## Icons

Draw an icon by name with `icon(h, name)`. It is 16 px square unless the class you pass sets a size. The names are the keys of [src/icons/icon-set.ts](../src/icons/icon-set.ts), such as `"plus"`, `"search"` and `"folder"`.

```ts
import { icon } from "@usepico/ui/client";

// in a view
icon(h, "chevron-down", styles.arrow);
```

- The `Icons` hook holds the drawing of each icon by name, with pico's own set as its defaults. An icon's path data lives in an `Icons` handler, never in a view.
- Add an icon under your plugin's name with `/` as `-`, such as `acme-db-ui-table` for `acme/db-ui`, in an `Icons` handler at stage `init`. Declare the name so that `icon` accepts it:

```ts
declare module "@usepico/ui/client" {
  interface PluginIcons {
    "acme-db-ui-table": true;
  }
}
```

- Scale the stroke width of one place with `--icon-stroke-scale` on the icon's class. Never set a stroke width: the `icon-stroke` token sets it for every icon.
- The description of the hook in [src/icons/icons.ts](../src/icons/icons.ts) has the drawing formats and the rules for replacing an icon.
