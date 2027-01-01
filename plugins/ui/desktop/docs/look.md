# The look

The window is made of islands. The strip and the sidebar lie on the `sidebar` token. Each Panel is a `background` card with 8 px around it.

Every color in the window's CSS is a token or a mix of tokens, except the edge rings and the soft shadow of a Panel, and the 1 px outline rings of the menu, the notices and the switcher, which are fixed `rgb()` colors. A theme plugin restyles the rest. The drop shadow of a floating layer comes from `--shadow`. [Colors, icons and CSS](../../docs/colors-icons-css.md) says how a plugin takes its colors from tokens.

## The strip

- On macOS the strip is the title bar. The page leaves free the room for the system's window buttons, and drags the window by the strip and by the top of the page that waits for a home. Other platforms keep the system's title bar.
- While connected the window says nothing about the connection. Otherwise one line at the end of the strip, which is `#root`, says so after a second.
- The end of the strip shows the Features that loaded plugins list in `bar`, after the connection line.
