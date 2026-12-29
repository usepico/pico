# @usepico/rewind

Rewinds a session to before one of its inputs: later model requests leave out that input and what followed, while the transcript keeps every entry.

Owns: the `rewind` entry kind, and `rangesOf` and `hiddenFrom` of its api, which tell which seqs the rewind entries of a session hide.

Rules for other plugins:

- A `rewind` entry hides every entry from the input it names up to its own seq. A plugin whose work covers hidden entries treats them as gone, as `pico/compaction` drops a summary that a later rewind reaches into.
