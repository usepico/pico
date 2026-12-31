# @usepico/titles

Gives each session a title, written by a model from the session's first exchange when a client of `pico/server` started it, or given by a caller with `pico/titles/set`, and else the first line of its first input without its Markdown marks, and streams the titles of every session.

Owns: the term title, the entry kind `title` with the key `title`, which only this plugin writes, once per session, and the setting `pico/titles/model`, which names the model that writes titles, checked with `pico/models/check` when it is saved; with none, the session's own model writes them.

Rules for other plugins:

- A plugin that shows a session's name in a window uses the title rules of `@usepico/titles/api`, so that the name it computes from entries it holds is the one the daemon streams.
