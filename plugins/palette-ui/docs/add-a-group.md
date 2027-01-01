# Add a group to the search box

A group is a source: a function that answers rows for what the person typed. The box draws every group in the order the hook lists them.

## Add the group

1. Add `{ type, title }` to the hook `pico/palette-ui/sources` for Mod+K, to `pico/palette-ui/new-tab` for the New tab box, or to both. The type starts with your plugin's name, such as `me/notes/notes`.
2. Provide the source of that type in the `features` of your UI plugin with `PaletteSource(type).toLayer({ search })`.

A listed type that nobody provides shows no group and is warned about once. `new-tab` lists no Commands and no Messages unless a plugin adds them. The rest is in the descriptions of the two hooks in [src/api.ts](../src/api.ts).

## Answer rows

```ts
PaletteSource("me/notes/notes").toLayer({
  search: (query) =>
    Stream.succeed(
      matchItems(query, [
        {
          id: "sail",
          label: "Sail plan for Friday",
          detail: "harbor",
          run: Effect.succeed({
            feature: "pico/settings-ui/settings",
            props: {},
            where: "reveal" as const,
          }),
        },
      ]),
    ),
});
```

`search(query, asker?)` answers a `Stream` of whole lists, and each list replaces the group's rows. The first list may take any time. The next letter interrupts it. The query `""` asks for the rows to show before the person has typed.

An item is `{ id, label, detail?, tab?, marks?, run }`:

- `marks` are `[start, end)` ranges of the label to draw bold. `matchItems` matches a query and makes them.
- `tab` is the `{ feature, props }` that `run` opens. The New tab box compares it with the open tabs and says "Go to open tab" in place of `detail`.
- `run` answers the tab to open, `null`, or fails with `CommandFailed` and one line for the person. It may use what the layer was built with.

## What the box does with a group

- A source that throws, fails or sends a malformed item gets a line in its group, such as "Notes could not be searched.", and a warning. One that fails with `CommandFailed` shows that message and is asked again every second, and its line stays until it answers.
- An id sent twice shows once, with a warning.
- A source with no answer after 10 seconds is warned about once, and its group goes on waiting. A stream that ends without an answer is warned about and shows no rows.
- After a letter a group keeps drawing its last rows, which cannot be chosen, until it answers or 200 ms pass. Then it says it is loading.

## Asker and where a pick opens

Only a source of the New tab box gets `asker`: the `panel` that asked and its `tabs`. A pick there opens in that Panel, whatever Panel is in use, and always with `where: "reveal"`. `run` starts after the box has closed and the focus is back. Mod+K keeps the `where` of each item.
