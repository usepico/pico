# @usepico/compaction

Summarizes a session's conversation, on request or in the background once a reply's request used more than three quarters of the model's context window, so later requests send the summary in place of what it covers.

Owns: the `compaction` entry kind, whose data is `upTo`, `summary` and `usage`.
