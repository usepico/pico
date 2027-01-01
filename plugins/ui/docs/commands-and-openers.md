# Commands and openers

Three ways to run code from the window without a click in your own tab.

|                | What it is                                                                         | Who runs it                                                 |
| -------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Command        | Code that runs in the window, named under your plugin's name.                      | `pico/keys-ui` binds keys to it, and other code can run it. |
| Opener         | An entry of a + menu that makes the tab it opens.                                  | The + menu of a Panel.                                      |
| New-tab answer | A component that answers the + of a Panel and Mod+T in place of the window's menu. | The window, at each request.                                |

## A command

`commands` of `UiPlugin.define` lists commands with an id under your plugin's name, a label, and an effect that answers the tab to open, or null to open nothing.

```ts
commands: [{ id: "acme/todo-ui/open-first", label: "Open the first todo", run: Effect.succeed({
  feature: "acme/todo-ui/item", props: { id: "1" }, where: "reuse", focus: true,
}) }],
```

- The answer is `{ feature, props, where }`, with optional `from`, `focus`, `at` and `into`. These mean what they do for [`Layout.open`](open-tabs.md). The tab opens the way a `Layout.open` with no caller of its own does.
- To start from an open tab, as that tab's own request would, return that tab as `from`. The phone ignores `from`.
- The window runs the command with the plugin's own services, while the plugin's layer is open.
- A command that cannot act fails with `CommandFailed` and one line for the person. Whoever ran it shows the line.

### Ask for the focus

A command that returns `focus: true` with its tab asks the window for the focus. The focus goes to the element with `data-autofocus`, also from a field the user types in or from elsewhere in the tab. When the tab has none, the focus stays where it is inside the tab, or else goes to the tab's title.

The window claims the focus when the command starts, so a click or Tab by the user while the command waits for its answer keeps the focus where the user put it; keys typed meanwhile do not. [Where the focus goes](focus.md) says how a component declares the element that takes it, and the one that takes over when the focused element goes away.

## An opener

`openers` of `UiPlugin.define` is a stream of lists of openers, now and after each change. An opener has a `label` and `open(panel)`, which gets the tabs of the Panel whose + it is, the active one first, and answers the tab to open there. The plugin's layer stays open, and a new version of it waits, until `open` has answered.

`UiPlugin.Loaded` lists the openers of all plugins as `ReadyOpener`s, each with `run(panel)`, which makes the tab and opens it in that Panel. On the phone that list is empty: the phone's own menu runs the openers, and no other code can.

## Answer the + of a Panel

A component that answers the + of a Panel and Mod+T names its id in the `NewTab` hook, and listens with `NewTabRequests`.

```ts
NewTab.on("extend", () => "pico/palette-ui/box"); // in hooks

// in the component: requests arrive only while this subscription runs
subscriptions: () => [
  Subscription.make(
    "new-tab",
    Stream.unwrap(
      Effect.gen(function* () {
        const requests = yield* NewTabRequests;
        return requests("pico/palette-ui/box").pipe(
          Stream.map(({ panel }) => Message.Asked({ panel })), // the request has panel and tabs
        );
      }),
    ),
  ),
],
```

- Each request carries the `PanelId` of the Panel that asked, and the tabs of that Panel, the active one first.
- The component opens the tab itself with `Layout.open`, or with a command's answer, and `into` set to that `PanelId`. Or it runs an opener from `UiPlugin.Loaded` for it.
- The phone app makes no request.
- The description of the hook in [src/tabs/new-tab.ts](../src/tabs/new-tab.ts) says when the window shows its own menu instead.
