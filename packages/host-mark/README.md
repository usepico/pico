# @usepico/host-mark

Draws a host's icon, 16 dots in a colour, from its HostId.

Owns: the icon of a host, `markView` for views made with `effect/ui` and `markElement` for plain DOM. The shape and colour rule lives here only: the first 4 bytes of the HostId choose one of the 6090 connected shapes, and the 5th byte chooses one of 12 hues.

Rules for other plugins:

- Draw a host's icon with this package everywhere, so the same HostId shows the same picture in every place and on every device.
- To change how the icon looks, replace `markView` and `markElement` here. Callers pass an id and a size and know nothing of dots.
- Importing the package costs nothing. The table of shapes is built when the first icon is drawn.
