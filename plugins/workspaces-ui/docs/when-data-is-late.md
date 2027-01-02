# When data is late

The group of a session depends on its pin, and in "Needs you first" on its mark. So the list waits for them before it draws.

## At a window's start

- The list waits for the pins that pico sends, and not for the last ones the device saved, because another device may have changed them.
- If pico has not answered after half a second, the list draws from the saved pins, or without pins when there are none. Pins that come later move rows, as a change from another device does.
- In "Needs you first" the list also waits for the marks.

## Later

- A disconnect and a change of grouping keep the last pins without waiting.
- While `pico/pins` is off, the list has no pins.
- While `pico/unread` is off, the list reads `pico/loop/states` for the marks Needs you, Paused and Running, and draws no Failed or Unread. When that stream fails too, the marks known so far stay. The list has no marks only when none were known, until a connection brings them.
