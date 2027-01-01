# Hosts

A host is a pico the phone is paired with. The app's own page adds, shows and removes hosts. No host's page can.

## The list

- The list is one keychain item, in the order the hosts show (`ios/App/App/HostList.swift`). Only the app's own page changes it.
- A list that cannot be read is not an empty list. Nothing changes it until the user starts over, confirmed.
- A change that the keychain refuses changes nothing, and the screen says so.

## One web view for each host

Each host has its own web view, bridge, data store, page folder and `Shell` plugin, made for that host.

- No page gets the list. A page hears only the name the user gave its own host and its own id, never another host's id, name or number.
- Each web view's one message handler passes only calls of that page's own plugin, `Shell` for a host and `Hosts` for the app's own page. It matches by plugin name and in the main frame, so no page loads another plugin by its class name.
- At most 3 host web views are alive. A fourth host gets its web view only after the one shown least lately has written its drafts and its stack and is gone. A host never has two web views at once.
- Until then, an empty page with that host's icon and name stands in its place. It also stands in for a host whose own web view is giving way.
- The same empty page also covers a web view whose page has not said where it is, until the page speaks, for at most 5 seconds. It goes with a short fade.

## Pair a host

- Only the app's own page pairs. A `usepico://` link only fills in its form, because any web page can open one. No host's page hears it.
- The token a pairing gives is in the keychain and nowhere else.
- After pico has unpaired the phone, only the host id and the name stay. Pairing again keeps the name and place.
- What the app stores for a home or a paired pico is under that pico's keys in the device database.

## Remove a host

1. The removal changes the list first, in one write.
2. For 6 seconds, which the app counts, Undo puts the host back in its place.
3. Then the host's page folder and web data go. At the next start so does whatever no host in a list that was read owns.

A removal does not unpair the phone on the host. An Undo that fails keeps the host's data, and the notice runs again.

## Which pico the app shows

The app shows the pico of its home file, as a host that is never in the list. Else it shows the current host, else the start screen. [Run it](run-it.md) says how `bun run mobile` keeps the home file.
