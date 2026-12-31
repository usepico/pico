# @usepico/skills

Lists in every model request the skills a session's model may use, found in `SKILL.md` files under `.agents/skills` from the git root down to the working directory, `<home>/user/skills`, `~/.agents/skills` and the folders the plugins that are on for the session bring.

Owns: the term skill, the hook `pico/skills/roots` and the action `pico/skills/list`.

Rules for other plugins:

- A plugin that shows the skills a session may use calls `pico/skills/list` with the session, which answers the list the session's model request holds, and reads no skill folder itself.
