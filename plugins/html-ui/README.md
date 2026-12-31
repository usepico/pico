# @usepico/html-ui

Draws a string of HTML in a sandboxed frame in pico's theme, and shows a `.html` or `.htm` file rendered in the file page.

Owns: the Feature `HtmlView`, which other plugins render, and the view `pico/html-ui/view`, offered for text files whose name ends in `.html` or `.htm`, in any case.

Rules for other plugins:

- `HtmlView` renders phrasing content, so it may stand inside a paragraph. With `height: "content"`, the default, it is as tall as the page's content up to 2000 px and scrolls inside past that, and the body has no padding and no outer margin; with `"fill"` it fills the box its parent gives it, and the body has 16 px of padding. The page first sees a 600 px high window, then one as high as its content, so a page with `min-height: 100vh` settles near 600 px plus its padding.
- The page runs scripts in a sandbox with an opaque origin: it reads no storage and no cookie of pico, no document of pico's window, no `server.json`, no `window.pico` and no Capacitor bridge, every permission it asks for is refused, it opens no window, and what it posts to the parent reaches nothing but its own frame and the place its next version opens at. A frame the page makes inherits the sandbox, so a site in it has an opaque origin and no storage.
- A page loads what it asks for from the network, over http, https and ws, and sends what it holds anywhere, so put nothing in a page that must stay on the device. `127.0.0.1` in a page is the device pico runs on, which on the phone is the phone.
- A click on a link and the submit of a form do nothing, unless the page's own handler takes them. A page that sets location, refreshes, or calls `form.submit()`, which fires no submit event, leaves its frame, and loses its state: the desktop window then shows an error page and the page again, once, and the phone's web view cancels the navigation and keeps the page. The phone loads no frame but the page's own, so a frame the page makes stays empty there.
- A new version of a page takes the old one's place when it has loaded, or after 10 seconds at the latest; the first version shows at once. A page whose head waits for a server that never answers stays blank until the browser gives up, as in any browser.
- The page starts with pico's theme tokens as CSS custom properties and a small base style, both in a cascade layer, so any rule of the page wins. A canvas refuses a token's `light-dark(...)` text and does not redraw when the theme changes: draw with `getComputedStyle(element).color`.
- Window shortcuts do not run while the page has the focus. A file over 1 MiB shows a notice with the source one click away, and a changed file replaces the page where it was, keeping its scroll place.
- The frame document, its messages and the font it is sent belong to pico/ui and the two shells, not to this plugin.
