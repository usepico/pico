# Show HTML

`HtmlView` draws a string of HTML in a sandboxed frame in pico's theme. It renders phrasing content, so it may stand inside a paragraph.

## Height

- `height: "content"`, the default: the frame is as tall as the page's content, up to 2000 px, and scrolls inside past that. The body has no padding and no outer margin.
- `height: "fill"`: the frame fills the box its parent gives it, and the body has 16 px of padding.

The page first sees a 600 px high window, then one as high as its content. A page with `min-height: 100vh` therefore settles near 600 px plus its padding.

## New versions of a page

A new version of a page takes the old one's place when it has loaded, or after 10 seconds, plus up to 3 when the old page does not answer. The first version shows at once.

A page whose head waits for a server that never answers stays blank until the browser gives up, as in any browser.

## Place

`top`, in pixels, is where the first version starts scrolled. Each time the page scrolls, the frame's element emits `Scrolled` of `@usepico/files-ui/api` with the new top, and the window's own placing of the page emits none. A page that is still loading is kept the same way, also when a picture never arrives, and so is a scroll the page makes itself. A page that is too short to reach `top` is put there again each time it grows, until the reader scrolls it elsewhere. `pico/files-ui` keeps that place for the tab and gives it back as `top`. A page in a reply gets no `top`, and nothing above it listens, so it keeps no place.

## Theme

The page starts with pico's theme tokens as CSS custom properties and a small base style, both in a cascade layer, so any rule of the page wins.

A canvas refuses a token's `light-dark(...)` text and does not redraw when the theme changes. Draw with `getComputedStyle(element).color`.

## Not this plugin's

The frame document, its messages and the font it is sent belong to `pico/ui` and the two shells, not to this plugin.
