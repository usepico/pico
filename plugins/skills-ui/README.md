# @usepico/skills-ui

Lists your skills in the `@` list of the message field, and opens a skill's file when you click its chip.

The group is titled Skills. The picture in the [`mentions-ui`](../mentions-ui/README.md) README shows it.

## How it behaves

- The group lists what `pico/skills/list` answers for the session. A skill whose name matches what you typed comes before one that only its description matches.
- A skill chip in a sent message opens the skill's `SKILL.md` in a tab named after the skill's folder.

## Watch out

- The skill's tab needs [`files-ui`](../files-ui/README.md). While it is off, the tab says "The file page is not available". skills-ui does not require files-ui, because that would take the Skills group out of the list too.
