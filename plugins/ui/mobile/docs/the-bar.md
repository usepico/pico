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

## Counts

The app's own page keeps one connection for each paired host while the app is in front (`src/app/service/counts.ts`). It asks each once for `pico/sessions/attention`. It closes them all when the app enters the background, and not when Control Centre comes down.

- A host's line is Connecting, Connected, Offline or Refused. Connected has no count for a pico from before the stream.
- Offline says since when: the time this app saw the connection end, else no time.
- Refused is a pico that refused the phone, saved through the same `unpair` as a host's page. It is also the line of a listed host whose own page saved that pico unpaired it.
- A connection that ends keeps its look for 3 seconds. One that answered and was open for 5 seconds is then tried again at once. Any other is tried again after 1, 2, 4, 8, 16 and then 30 seconds, each with up to a quarter more.
- The icon of a host with running sessions breathes as a whole. With Reduce Motion it stands still. An offline host's icon is hollow and grey.
- The sheet lists the waiting sessions of the other hosts under "Needs you", the oldest first. While a finger is on the rows they stand still, and they move when its own release comes, or when the sheet opens or closes.
- A tap on a badge, or on a "Needs you" row, opens that session on its host. A tap on a host row only switches to it.
- A host's page hears one number, `othersNeedYou`, in its `host` event. [What a page can do](what-a-page-can-do.md) has the rest.
- A try that the host has not answered within 15 seconds ends, and a host that sends more than 2 MB in a window of 10 seconds loses its connection (windows are fixed, so up to twice that can pass around the edge of two). Both are tried again by the backoff. A host that lacks the stream or refuses it stays Connected with no count; any other failure of the stream is a lost connection.
- Every text a host sends is cut and drawn as text: at most 200 characters for a question and 100 waiting sessions for a host.

## Switch host with a swipe

A swipe along the bar moves both pages with the finger, in Swift. It switches past a fifth of the width, or on a flick.

- When the finger lets go, the list is written, and the bar names the new host, while the pages settle.
- A write that the keychain refuses settles the pages back and says so.
- A host with no web view alive is shown by its icon, which the app's page draws as a picture, and its name.
