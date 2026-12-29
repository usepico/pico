# @usepico/compaction

Summarizes a session's conversation, on request or in the background once a reply's request fills most of the model's context window, so later requests send the summary in place of what it covers.

Owns: the `compaction` entry kind, the share of the context window above which it compacts on its own, and `pico/compaction/context`, the stream of how full a session's window is.

Rules for other plugins:

- A client that shows how full the window is reads `pico/compaction/context` and compares or divides what it gets: the share stays here, in tokens as `compactsAbove`, and the stream takes the newest reply and the newest compaction the way the automatic trigger does, rewinds and failed model results included.
