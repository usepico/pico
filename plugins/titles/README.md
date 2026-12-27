# @usepico/titles

Gives each session a title, written by a model from the session's first exchange when a client of `pico/server` started it and else the first line of its first input, and streams the titles of every session.

Owns: the term title, the entry kind `title` with the key `title`, and the setting `model`, which names the model that writes titles; unset, the session's own model writes them.

Rules for other plugins:

- A plugin that shows a session's name in a window uses the title rules of `@usepico/titles/api`, so that the name it computes from entries it holds is the one the daemon streams.
- A plugin that lists a session's entries draws no row for the `title` entry.
- A plugin that stores a title writes the `title` entry, which the transcript keeps once. A model asks again, with the same two messages, after each run that ends Done, until an entry exists.
