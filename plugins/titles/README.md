# @usepico/titles

Gives each session a title, the first line of its first input, and streams the titles of every session.

Owns: the term title, a session's name derived from its first input that is not a notice.

Rules for other plugins:

- A plugin that shows a session's name in a window uses the title rules of `@usepico/titles/api`, so that the name it computes from entries it holds is the one the daemon streams.
