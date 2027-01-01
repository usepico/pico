# What a shell provides

A shell is the part of an app that lays out tabs and says where pico is. `FrontEnd` takes five things from it. This excerpt of [the desktop window's call](../../desktop/src/page/service/front-end.ts) shows them:

```ts
Page.FrontEnd({
  source: fromServerJson(launch, origin), // where pico is
  keyPrefix: homeKeys(launch), // under which key prefix its data lives
  plugins: pagePlugins({ content, origin, importEntry, reload }),
  requests, // a queue of Layout.open requests for the shell to carry out
  tabs, // the tabs the shell shows
});
```

## Where pico is: the source

The source is an effect that answers a `Target`, the pico to connect to, or a reason a person can read.

- What a shell's page runs of this package knows no `server.json`, home directory or app URL. The shell's own code tells it where to connect.
- `@usepico/ui-page/home` finds the pico home for a process that starts a shell, the way the `usepico` command does.
- While the front end is not connected, or is still connecting, it asks the source again each second. So a source answers at once with where pico is now, or with a reason.
- A shell that reaches pico through a relay has [its own rules](relay.md).

## Under which keys: the key prefix

Each pico a shell can connect to gets a key prefix that no other prefix starts with. Everything kept for that pico, such as its sessions and plugin answers, is under it.

A prefix stays with its pico: the copies of sessions the connected pico does not have are deleted.

## Which plugins: the plugin source

`@usepico/page-build` builds a shell's page with every plugin in it, on one copy of effect. A shell gives the front end the plugins of its page through `listedFrom`.

- A shell's source imports the module of a plugin that its page holds.
- It lists a plugin only when pico has it on.
- While pico answers, only the plugins it lists run. The last ones the device knows run in a page that starts without it.

## Which tabs: `shownTabs`

A shell publishes the tabs it has to `shownTabs`, first once the saved ones are back, and then after each change. A tab that moves is in every value. Each value also names the Feature the current Space's sidebar is set to show, also while it is hidden, or null.

`pico/workspaces-ui` discards a blank draft that none of the values shows, if a tab showed it in this window or it existed when the window started. A blank draft it made just now, whose tab was never shown, stays.

## Commands of the shell

A shell offers commands of its own, such as `pico/ui/toggle-sidebar` in the desktop window, through `ShellCommands`, from where its layout can act on them. The front end hands every plugin the commands of all loaded plugins and of the shell, each ready to run. It holds the plugin's layer while one runs, and has the shell open the tab it returns.

## Closing

A shell whose window can wait before it closes waits for `DraftStore.written`, up to a limit. The page ends with its database worker, which may not have run its last writes yet. A page that reloads need not wait: what it hands the worker as it goes is still written.
