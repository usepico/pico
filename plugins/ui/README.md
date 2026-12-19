# @usepico/ui

Collects the views, slot fills, color tokens and theme layers plugins offer, and passes requests to open a view to every client.

Owns: the terms view, slot and fill.

Rules for other plugins:

- A view, listed or filling a slot, is a streaming query whose items are ViewOps.
