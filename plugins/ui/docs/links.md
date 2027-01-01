# Links

A plugin that shows text with links lets other plugins decide what a link opens. Your plugin draws each link through `OpenLink`. A plugin that owns a kind of link claims it in the `pico/ui/links` hook.

## Draw a link

`OpenLink` is a headless component. It runs the `Links` hook for one `href`, and gives the parts that make an element a link once a plugin has claimed it.

```ts
OpenLink(h, {
  key,
  props: { href, base, plain: "reuse" },
  view: (opener) => {
    const link = opener.frame(opener.link(h.a));
    return opener.claimed ? link.class(styles.opens).children(text) : link.children(text);
  },
});
```

- `plain` says what a plain click does: `reuse` or `reveal` (see [Open tabs](open-tabs.md)). `OpenLink` runs `Links` and opens the target itself.
- `opener.claimed` tells whether a plugin has claimed the link. An unclaimed link does nothing.
- `opener.link` adds `role="link"`, `tabindex="0"` and Enter to a claimed element, and `opener.frame` adds the click.
- The claim is worked out again when the `href` or `base` changes, and when a plugin's list of handlers changes.
- A click that ends a drag across text opens nothing, so that the drag selects. A click without a press, such as a screen reader's or a script's, opens.
- A click for which `isMod` holds, or Enter with those keys, opens with `beside`. A Mac's Control+click is a right click and opens nothing.
- Draw with `OpenLink` each link that does not open in the system's browser or mail app.

## Claim a link

A handler of the `Links` hook sets `target` to a Feature of its own plugin, with the props `Layout.open` gives it.

```ts
Links.on("extend", (link) =>
  link.target === null && link.href.startsWith("https://tickets.example.com/")
    ? { ...link, target: { feature: "acme/tickets-ui/ticket-page", props: { id: 42 } } }
    : link,
);
```

The description of the hook in [src/links/links.ts](../src/links/links.ts) holds the rest: what `href` and `base` are, the mention links, the stages, and what makes the window skip a handler.
