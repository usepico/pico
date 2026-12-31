# @usepico/guide

Teaches the model how pico works, so it can help you change it, such as writing a plugin.

The model's request lists the skill, with the path of its `SKILL.md`:

```
Skills: when a task matches one below, read its SKILL.md first and follow it.
- write-plugin: Write, change or fix a pico plugin. Use when pico should get a new tool, work differently through code, or bring a skill with a plugin, and when a plugin in user/plugins/ is off or pico runs without user plugins. (<home>/versions/<version>/plugins/guide/skills/write-plugin/SKILL.md)
```

## How it behaves

- It adds its `skills/` folder to the folders [pico/skills](../skills/README.md) lists from.
- The model reads a skill's file only when its task matches the skill's description.
- A skill about pico as a whole belongs here. A skill about one plugin comes with that plugin, through the `pico/skills/roots` hook.

## Watch out

- A skill here is read in an installed release. It names pico's files by paths relative to its own folder, and only files a release has.
