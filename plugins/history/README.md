# @usepico/history

Indexes what users sent and the text the assistant wrote in every session, and lets the model and other plugins search and read it.

Owns: the `history` tool group.

Rules for other plugins:

- Every `input` entry that is not a notice is indexed as a user message with its `from` as the sender, so text a plugin sends as an input is searchable; send tool output as a notice to keep it out.
