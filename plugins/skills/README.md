# @usepico/skills

Tells the model which skills it may use, so it reads one when a task matches. A skill is a folder with a `SKILL.md` that has a name and a description.

Two skills, one from the project and one from your own folder, as the model's request lists them:

```
Skills: when a task matches one below, read its SKILL.md first and follow it.
- release: Cut a release of the shop. Use when asked to ship. (/home/ana/shop/.agents/skills/release/SKILL.md)
- tone: Write replies in a friendly tone. (/home/ana/.pico-next/user/skills/tone/SKILL.md)
```

## How it behaves

- Skills come from `.agents/skills` in each folder from the git root down to the working directory, from `user/skills` in pico's home, from `~/.agents/skills`, and from the folders of plugins that are on for the session.
- Folders are read for each request, so an edited `SKILL.md` applies to the next one.
- A skill whose `SKILL.md` says `disable-model-invocation: true` is not listed. Your skill hides a plugin's skill of the same name, even when yours is not listed.
- A plugin adds a folder with the `pico/skills/roots` hook, as [guide](../guide/README.md) does.

## Watch out

- To show the skills a session may use, call `pico/skills/list` with the session. It answers what the model's request holds. Do not read skill folders yourself.
