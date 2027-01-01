# Show a page you did not write

A plugin that shows a page it did not write, such as an HTML file, renders `HtmlView` of `pico/html-ui`. It builds no frame of its own.

`HtmlView` draws the page in a frame that loads `frame.html`. Each shell serves that document beside its page and allows exactly that document, `frameFile`, as a frame. The frame's isolation is its sandbox, and no plugin loosens it.

## The messages of the frame

The window and the frame talk in two kinds of messages, which `@usepico/ui/frame` exports as schemas.

| `FrameCommand` from the window | What it does                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page`                         | Loads the page's `html`, its `scroll`, a `mode` of `content` or `fill`, a `font`, and the theme's `tokens` and `scheme`. The frame takes only its first `page`. |
| `theme`                        | Changes the tokens and the scheme.                                                                                                                              |
| `scroll`                       | Scrolls to `top`.                                                                                                                                               |
| `ping`                         | Asks the frame to answer with `pong`.                                                                                                                           |

| `FrameReport` from the frame | What it says                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                      | The frame document has started.                                                                                                                                                                                                                                                                                      |
| `loaded`                     | The page of a `page` command has loaded.                                                                                                                                                                                                                                                                             |
| `pong`                       | The answer to `ping`, with the `top` scroll.                                                                                                                                                                                                                                                                         |
| `height`, `scroll`           | The height of the page, or the `top` the user scrolled to.                                                                                                                                                                                                                                                           |
| `open`                       | The user followed a link. The `url` is http, https or mailto, and the window opens it in the system's browser or mail app. Where the browser reports user activation, as Chromium does, the window opens it only while the user has just clicked or pressed a key in the frame, and not within a second of the last. |

How html-ui uses the frame, and what a page may do in it, is in [its README](../../html-ui/README.md).
