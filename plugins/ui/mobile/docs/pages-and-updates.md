# Pages and updates

## The two pages

The app comes with two pages.

- Its own page is the only one that sees the list of hosts, a pairing link or the camera. It has the start screen, the Hosts screen and the form that adds a host.
- The other page shows in a host's web view until the host has a page of pico's, and it fetches one. A host's page then shows everything else.
- No version rule ties app and page. A page from before several hosts still starts, and its button opens the app's own page.
- A host's page that never saved a stack opens on a new session, if a loaded plugin offers one and no page has been opened on the list by then.

## Keeping a page

Each host keeps the page it shows and the one before it, until another page is whole. The pages come from its own pico and are excluded from the iOS backup. Each file is used only after its size and sha256 match `page.json`.

## Trying a new page

A new page goes on trial. It must say that it started within 10 seconds in which its host was in front: the app active, the host shown, the app's own page closed. Otherwise it is refused by its id until pico has another page, and the page before comes back. With no page before it, the app's own fetching page shows.

A ready page goes on trial when its host's web view starts. It replaces the shown one, once the page has finished or failed writing what it keeps:

- at once, while the user has not touched the page since the app came to the front, and no text field has the focus;
- otherwise when the app next leaves the front.

## Where a page comes back

The saved stack holds each page's id with its tab, and the device database holds each page's reading place under that id, for each host. After the app starts again, its page reloads, or the app comes back to a host, each page is at the place its reader left it.

- Closing a page ends its place. Opening the same file again starts at its top.
- A link that names a line goes to that line, not to the kept place.
- A stack that cannot be read starts at the session list. The places of the pages above it go; the session list's own place stays, since it is the same page.

## Leaving

The app tells a page to write what it keeps with a `leaving` event. The page answers each event with one `showInstalledPage` call.

- A page of this version marks the call with `pressed`. A press on Hosts opens the app's own page when the writes have finished or failed, and an answer never does.
- A page from before sends no mark. The app counts the events without an answer, and takes the call that answers one for no press, whatever the time.
- The app waits at most 5 seconds for an answer, and the page gives up its writes after 3 and goes on. So a press on Hosts may wait up to 3 seconds.

## Whether the app has a bar

A page says with `Shell.atRoot` whether it is at the bottom of its stack, and learns whether the app has a bar. With a bar, the page has no Hosts button. Without one, the button stays on every page. That is the case in an app from before the bar, and for the home file's page.
