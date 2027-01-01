# The sandbox

## What the page can reach

The page runs scripts in a sandbox with an opaque origin. It reads no storage and no cookie of pico, no document of pico's window, no `server.json`, no `window.pico` and no Capacitor bridge. It does get pico's theme tokens and font. On the desktop every permission it asks for is refused (`plugins/ui/desktop/src/main/start.ts:160`); on the iPhone the camera, microphone and motion are (`HostViewController.swift:218-231`). It opens no window.

What it posts to the parent reaches nothing but its own frame, the place its next version opens at, and the browser through a click of the user. A frame the page makes inherits the sandbox, so a site in it has an opaque origin and no storage.

## The network

A page loads what it asks for from the network, over http, https and ws, and sends what it holds anywhere. Put nothing in a page that must stay on the device. `127.0.0.1` in a page is the device whose screen shows the page, so on the phone it is the phone.

## Links

- A click by the user on a link with an http, https or mailto address opens it in the user's own browser, and the page stays as it is. A link whose handler stops the click from spreading still opens.
- Other addresses, relative ones, and a link whose click the page cancels, on the link or on the window, do nothing. `#part` scrolls in the page.
- The page cannot open the browser unasked. After a click in it, the page can have an address of its choice opened. On the desktop that is at most one a second while the click lasts (`src/ui/frame.ts:167`); on the phone the web view refuses it unless the message comes from a tap in the frame.

## Forms and navigation

The submit of a form does nothing, unless the page's own handler takes it.

A page that sets location, refreshes, or calls `form.submit()`, which fires no submit event, navigates the frame away and loses its state. The desktop window then shows an error page and the page again, once. The phone's web view cancels the navigation and keeps the page.

The phone loads no frame but the page's own, so a frame the page makes stays empty there.
