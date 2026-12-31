# @usepico/skills-ui

Offers the user's skills as a group of the list that typing @ in the message field opens.

Owns: the source `pico/skills-ui/skills`, titled Skills, the Feature `pico/skills-ui/skill-page` with props `{ path }`, which draws `FilePage` of pico/files-ui for the path and is named by the skill's folder, and the claim of skill mentions through `pico/ui/links`.

Rules for other plugins:

- The skill page says that the file page is not available while pico/files-ui is off. pico/skills-ui does not require pico/files-ui, which would take the Skills group out of the list.
- The group lists what `pico/skills/list` answers for the session, ranked by `matchItems` of `pico/palette-ui`, so that a skill whose name matches the query comes before one whose description does.
