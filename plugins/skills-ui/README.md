# @usepico/skills-ui

Offers the user's skills as a group of the list that typing @ in the message field opens.

Owns: the source `pico/skills-ui/skills`, titled Skills.

Rules for other plugins:

- The group lists what `pico/skills/list` answers for the session, ranked by `matchItems` of `pico/palette-ui`, so that a skill whose name matches the query comes before one whose description does.
