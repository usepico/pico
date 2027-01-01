# The bar and the sheet

The app's own web view draws the bar of hosts and the sheet of hosts, with icons from `@usepico/host-mark`. It covers the screen over every host's page and shows that page through. It takes the touches inside the bar only (`HostScreen.takesTouch`), or all of them while the sheet is open. A host's web view always has the whole screen.

## When the bar shows

- While a host's page loads, and while it is at its root.
- Not for a page that started without saying where it is.
- A page says it is not at its root while one of its menus or dialogs is open, and the app then moves the bar out of sight.
- Not while the keyboard shows.

A host's page that has said with `atRoot` that the app has a bar keeps its root page clear of the bar by `--pico-bar-room`, which plugin styles may use, and draws the fade in its own colors.

## The sheet

The app decides whether the sheet is open. A tap outside, a swipe down and VoiceOver's escape close it.

## What the app's own page is

The app's own page is one of these at a time: the bar, the bar with the sheet risen over it, a screen, or the form that adds a host. A swipe ends whenever it stops being the bar, as a pairing link or the Hosts button makes it a screen or the form.

Closing the form goes back to where it opened: to the bar over a host's page, and to the Hosts screen or the start screen when it opened over those.

## Switch host with a swipe

A swipe along the bar moves both pages with the finger, in Swift. It switches past a fifth of the width, or on a flick.

- When the finger lets go, the list is written, and the bar names the new host, while the pages settle.
- A write that the keychain refuses settles the pages back and says so.
- A host with no web view alive is shown by its icon, which the app's page draws as a picture, and its name.
