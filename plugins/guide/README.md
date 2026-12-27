# @usepico/guide

Brings the skills about pico itself, which a session's model reads when it works on the pico it runs in, such as how to write a plugin.

Owns: the skills in its `skills/` folder.

Rules for other plugins:

- A skill about pico as a whole belongs here. A skill about what one plugin does comes with that plugin, through `pico/skills/roots`.
- A skill here is read in an installed release, so it names pico's files by paths relative to its own folder, and only files a release has.
