# @usepico/host-mark

Draws a host's icon, 16 dots in one colour, from the host's id. The icon of an offline host is grey and hollow. The same id gives the same icon on every device.

A host's icon as `markElement` draws it, with a `happy-dom` window standing in for a page's `document`. A large dot is a dot that is on:

```ts
const { document } = new Window();
const hostId = "0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9";
const mark = markElement(document, hostId, "16px");
const dots = [...mark.querySelectorAll("circle")].map((dot) =>
  dot.getAttribute("r") === "1.72" ? "●" : "·",
);
for (let row = 0; row < 4; row++) console.log(dots.slice(row * 4, row * 4 + 4).join(" "));
```

```
● ● ● ●
· · ● ·
● ● ● ●
● ● · ·
```

## How it behaves

- The first 4 bytes of the id choose one of 6090 shapes: 7 to 11 dots that join up and touch all four edges. The 5th byte chooses one of 12 hues.
- `markView` draws the icon in a view made with `effect/ui`, and `markElement` in plain DOM. Both take an id and a size.
- A `null` id, for a host not known yet, draws the blank icon: 16 small grey dots, none on.
- `markView` and `markElement` take a state: `idle`, `running` (the whole icon breathes, with `markStyles` on the page; with Reduce Motion it stands still) or `offline` (hollow grey dots).
- The icon shows in the host bar of [ui-mobile](../../plugins/ui/mobile/README.md).

## Watch out

- Draw a host's icon only with this package, so that the same id shows the same picture everywhere.
- To change how the icon looks, change `markView` and `markElement` here. Callers know nothing of dots.
