# Open tabs

`Layout.open` asks the window to show a tab: a Feature with its props. The window decides where, from `where`.

```ts
$.run(Layout.open(ExecutionPage, { execution }, { where: "beside" }));
```

`$.run` starts a Command of Effect UI, such as `Layout.open`. The body of a Command normally starts inside the DOM event that issued it and runs there until it first waits or has run many steps, so shared state it writes at once is there for the next render.

Options, all optional: `where` (default `"tab"`), `from`, `at` and `into`.

## Where the tab goes

| `where`   | Desktop window                                                                                                                                                                                                                                                                   | Phone app                                                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `tab`     | A new tab in the most recently focused Panel, or in the Panel `into` names.                                                                                                                                                                                                      | Pushes a page.                                                                                            |
| `reuse`   | Takes the place of a tab that shows the same Feature: the active one first, in the most recently focused Panel that has one. Leaves every other tab. With no such tab, opens as `beside` when the request starts from a tab in a Panel, else in the most recently focused Panel. | Pushes a page.                                                                                            |
| `beside`  | Replaces nothing. The tab joins the most recently focused Panel other than the asking component's own, or a new Panel to its right when there is no other. It fills the only Panel while that is empty.                                                                          | Pushes a page.                                                                                            |
| `replace` | Takes the place of the tab whose component asks.                                                                                                                                                                                                                                 | Takes the place of the page that asks, and closes the pages above it. The session list is never replaced. |
| `reveal`  | Shows the Space and tab that already hold the same Feature and props, in any Space, and gives that tab the focus. Else it opens as `tab` does.                                                                                                                                   | Pushes a page.                                                                                            |
| `space`   | Opens the tab in a new Space.                                                                                                                                                                                                                                                    | Pushes a page.                                                                                            |

- A tab already open with the same Feature and props is shown instead of a second one, for every `where` but `space`. In the desktop window that covers the Space the tab would open in: the one `into` names for `tab` and `reveal`, else the current one. Only `reveal` looks in every Space. The phone returns to the page that shows it and closes the pages above, also for `space`.
- A component in the sidebar has no Panel of its own. `beside` then starts from the Panel `reuse` would have used.
- One phone tab is one page, and the session list, `pico/workspaces-ui/tree`, is always at the bottom of the stack.

## Open what a user clicks in a list

A list opens a row with `where: "reuse"`. At a click for which `isMod` holds, or at Enter with those keys, it opens with `"beside"`. `isMod` is Command on a Mac and Control elsewhere. A list ignores a Mac's Control+click, which is a right click.

## `into`: pick the Panel

`into` is a `PanelId`, which a [new-tab request](commands-and-openers.md#answer-the--of-a-panel) carries.

- For `tab` and `reveal`, it names the Panel the tab opens in. Every other `where` ignores it. A Panel that is gone, or in no Space, counts as no `into`.
- A Panel of another Space opens there, and the window shows that Space.
- `reveal` shows a tab that is open already, in any Space, before it looks at `into`.
- Without `into`, a tab goes to the most recently focused Panel.
- The phone app ignores `into`.

## `from`: start from another tab

A request made by a tab starts from that tab. A [command](commands-and-openers.md) has no tab, so it may return the open tab to start from as `from`. The phone ignores `from`.

## `at`: a place inside the tab

`at` asks the tab to move to a place, such as a line or a message. It is not part of the tab's props, so the saved layout, the recent tabs and the identity of a tab never hold it.

```ts
Effect.gen(function* () {
  const arrivals = yield* Arrivals; // in the component of the tab, inside a Mount
  yield* Stream.runForEach(arrivals, (at) => moveTo(at));
});
```

- The window hands `at` once to the component of the tab that the request shows or opens, through `Arrivals`.
- A tab whose component has not mounted yet, or is in another Space, gets it when it does. Until then only the newest `at` is kept. A tab that is closed first drops it.
- The same place asked again is sent again.
- From the moment a place is given until the component has handled it, the tab's element has the attribute `arrivingAttribute` (`data-arriving`).
- What `at` holds is for the plugin that owns the tab's Feature to decide. It ignores a value it cannot read.
- The phone hands `at` to the page it opens.

## The focus

- In a tab the user opened, the desktop window gives the focus to the element with `data-autofocus`, unless the user types in another field, or moves the focus elsewhere while the tab loads. The phone app gives it to none.
- `reveal` gives the tab the focus as `focus: true` does.
- The tab that an opener of the + menu answers opens as if it returned `focus: true`.
- A command asks for the focus with `focus: true`; see [Commands and openers](commands-and-openers.md#ask-for-the-focus).
