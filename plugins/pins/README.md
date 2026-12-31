# @usepico/pins

Keeps which sessions the user pinned and in what order, one list for all their devices.

Owns: the term pin and the pins database.

Rules for other plugins:

- A client that shows pins reads `pico/pins/list` and draws its list without pins while the plugin is off.
- A client that saves the list waits for one that pico sends at its start before it draws from the saved one, as another device may have changed the pins meanwhile.
- A pin is not part of a session. An archived session keeps its pin, and a deleted session loses it.
