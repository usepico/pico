# What the window gives a page

Small services and values a page half may read. The ones that only some shells have are null where a shell has none.

## Can the user see my element?

`WatchShown` is a mount that gives a component `true` while the user can see its element, and `false` otherwise: the window is in front and no tab, Space or page above it hides it. Use it to stop following data while the element is out of sight.

```ts
h.div.onMount(WatchShown().pipe(Mount.map((shown) => Message.Shown({ shown }))));
```

On the phone, another page covers the element by making it inert, and that counts as hidden.

## Which tabs are open

`Tabs.all` is a stream of `ShownTabs`, now and after each change. The first value comes once the tabs of the last window are back, and a tab that moves is in every value after it.

- `near` holds the tabs a `Layout.open` chooses from, those of the current Space in the desktop window. The tab `reuse` would replace comes before the others of its Feature.
- `others` holds the tabs of the other Spaces.
- `panel` holds the tabs of the Panel in use, the first Panel of `near`, as a Panel's own + menu is given them.
- `sidebar` is the Feature the current Space's sidebar is set to show, also while it is hidden, or null while it has none.

## Pick a folder

`FolderDialog` is the system's folder dialog, or null in a shell without one, such as the phone app. Where it is null, offer only a field for the path.

`choose` answers the absolute path of the folder the user chose. It answers null when they cancelled or a dialog is open already, and fails with the reason when it could not open.

## Open a file

`OpenFile` opens a file in the system's default app, or is null in a shell without one. Where it is null, show no button for it.

`open(path)` takes an absolute path. It answers `"opened"`, or `"shown-in-folder"` when the system would run the file as a program. It fails with one readable reason: the file is gone, it is no file, or the system could not open it.

## Which plugins failed to load

`UiPlugin.LoadFailures` is a stream of the plugins whose `./ui` this window tried to load and failed to, each with a `reason` that follows "Its UI did not load: ". It has a value now and after each change.

- It leaves out plugins still loading and plugins that pico lists as off. One tried again after a reconnect keeps its last failure for up to half a second.
- Each window tells its own failures.
- It is empty where the shell runs no plugin code.

## Where a tab's reader left it

`TabPlace` is a service with `last`, which gives the place the tab last kept for what it shows now or `null`, and `keep`, which remembers a new one. A place is any JSON value, and the plugin that draws the tab decodes `last` with its own schema and treats what it cannot read as `null`.

```ts
const place = yield * TabPlace;
yield * place.keep({ row: 7 });
yield * place.last; // { row: 7 } after a reload, null for content that kept nothing
```

- Both read and write memory, which the window fills from its device database before it draws the first tab. Writes reach the database at most every 0.4 seconds per tab, and when the page leaves.
- Each tab keeps the places of its last 20 contents, so a tab that shows a file again finds where it left it.
- A late `keep` after the tab shows other content is kept under the content it was made for.
- The phone saves the ids of its pages with its stack, so a page gets its place back after the app starts again. A shell that provides no `PlaceStore` keeps nothing: `last` is `null` and `keep` does nothing.
