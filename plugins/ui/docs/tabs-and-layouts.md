# Tabs, titles and layouts

What a plugin lists in `UiPlugin.define` so that the window can show its Features as tabs, sidebars and layouts. A Feature that `tabs`, `sidebars`, `bar` or the sidebar of a preset lists must open with no props, that is, declare `props: Schema.Struct({})`. A Feature that needs props opens through `Layout.open` or an opener ([Open tabs](open-tabs.md)). Titles, marks and the tabs of a preset take props.

## A tab in the + menu

`tabs` lists the Features the + menu offers. `UiPlugin.Loaded` gives each with its title.

## A sidebar

`sidebars` lists the Features a Space's sidebar can show.

- A Space has at most one sidebar, at its left.
- A sidebar is no Panel: it holds no tabs, and `Layout.open` never opens or replaces anything in it.
- While no loaded plugin offers a sidebar, none shows. Each Space keeps its own choice for when one does.

## A title and a mark

`titles` names the tabs of your Features. `UiPlugin.title(Feature, of)` takes one string for every tab, which also names the Feature in the menus. It also takes a function of the tab's props that answers a stream of strings. The newest string is the tab's title while the tab is there, and the menus use the Feature's name. A Feature without a title goes by its name.

`marks` shows a state beside a title. `UiPlugin.mark(Feature, of)` takes a function of the tab's props that answers a stream of `"unsaved"` or null. `"unsaved"` draws a dot in the place of the tab's close button. On the phone the dot comes after the title.

```ts
titles: [UiPlugin.title(SessionTree, "Sessions")],
```

## A button in the top bar

`bar` lists Features with no props for the end of the desktop window's top bar, after the line that tells the connection is down.

## A layout for a Space

`presets` offers whole layouts a Space can start from: a sidebar, a tree of named Panels with sizes, and the tabs that fill them. The window draws a small picture of each on a blank Space's page, and runs nothing until someone chooses it.

```ts
const chat = UiPlugin.preset({
  id: "pico/workspaces-ui/chat", // under your plugin's name
  label: "Chat",
  note: "Sessions and a new chat",
  sidebar: SessionTree,
  panels: { panel: "main" },
  tabs: Effect.gen(function* () {
    const session = yield* openNewSession;
    return { main: [conversationOf(session)] };
  }),
});
```

- `panels` is a tree. A `row` puts its children side by side, a `column` one above the other, and both nest. A `panel` has a name that `tabs` refers to.
- `share`, from 0 to 1, is a part of the width of the row or the height of the column that holds it, without the gaps. Children with no `share` split what is left evenly.
- `min` and `max` are in pixels along the same axis. They stay on the Panel while the Space lives, so a window that grows leaves a Panel at its `max`. A row or column left with one Panel drops its limits.
- `tabs` runs once, on the choice. It answers each Panel's tabs by name, the first of them shown. A Panel it leaves out stays empty.
- If `tabs` fails or dies, the window leaves the Space blank and tells the person.
- `tabs` runs in a scope that closes once the window has laid the tabs out, with a success exit, or has not, with a failure or an interrupt. Register what it creates for the tabs, such as a draft, with `Effect.addFinalizer`, to undo it when the exit is not a success.
- A preset is never laid out over open tabs.

## The layout of the first Space

`FirstOpen` is the hook `pico/ui/first-open`. Its value is the id of the preset a window lays out for its first Space when the device has no saved layout for the pico it connects to, or null for a blank Space. The description of the hook in [src/presets/first-open.ts](../src/presets/first-open.ts) says when the window decides.
