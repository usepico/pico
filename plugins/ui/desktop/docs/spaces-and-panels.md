# Spaces and Panels

## What a window holds

- A Space is one layout. The strip at the top lists the Spaces, and the window shows one at a time.
- A Space has at most one sidebar, at its left, which shows a Feature a plugin lists in `sidebars`. It is no Panel: it holds no tabs, and `Layout.open` never opens or replaces anything in it.
- The rest of a Space is Panels, and each Panel holds tabs.
- While no loaded plugin offers a sidebar, none shows, and each Space keeps its own for when one does.

## Start a Space

- The + of the strip makes a blank Space with the sidebar state of the Space it was made from.
- A chevron beside it lists Blank and each plugin's layout.
- A blank Space shows its name to edit, and a picture of each layout on its page, until a tab opens in it or a layout is chosen.
- A layout is never laid out over open tabs.

## The first open

A device with no usable saved layout for a home starts from the layout named by `pico/ui/first-open`. The window knows no plugin by name.

- With `null` or an unknown preset the first Space stays blank, and the window saves it like any layout. Only while the first open still waits for plugins to load or for its preset to be laid out does the window save nothing, as long as its one Space is as it made it. A quit while the first open still waits leaves the next start a first open. A preset that fails ends it, and the window saves what it shows.
- [Tabs, titles and layouts](../../docs/tabs-and-layouts.md) says how a plugin offers a layout.

## Limits of an empty Panel

Dockview does not save the limits of a Panel that has no tab, so the window stores them with the layout.
