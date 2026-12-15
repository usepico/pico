import type { Skill } from "./skill-file.ts";

export const skillsPart = (skills: ReadonlyArray<Skill>) =>
  [
    "Skills: when a task matches one below, read its SKILL.md first and follow it.",
    ...skills.map(({ name, description, path }) => `- ${name}: ${description} (${path})`),
  ].join("\n");
