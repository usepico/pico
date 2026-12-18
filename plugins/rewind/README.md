# @usepico/rewind

Rewinds a session to before one of its inputs: later model requests leave out that input and what followed, while the transcript keeps every entry.

Owns: the `rewind` entry kind, whose data is `{ input }`.

Rules for other plugins:

- A `rewind` entry hides every entry from seq `input` up to its own seq. A plugin whose work covers hidden entries treats them as gone, as `pico/compaction` drops a summary that a later rewind reaches into.
