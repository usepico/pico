export interface Skill {
  readonly name: string;
  readonly description: string;
  readonly path: string;
}

export type SkillFile =
  | { readonly _tag: "Listed"; readonly skill: Skill }
  | { readonly _tag: "Hidden"; readonly name: string }
  | { readonly _tag: "Broken"; readonly reason: string };

// The Agent Skills specification caps a description at 1024 characters.
const maxDescription = 1024;

const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u;

const broken = (reason: string): SkillFile => ({ _tag: "Broken", reason });

const oneLine = (value: unknown) =>
  typeof value === "string" ? value.replaceAll(/\s+/gu, " ").trim() : "";

const parsed = (yaml: string): { readonly fields: Record<string, unknown> } | string => {
  try {
    const value: unknown = Bun.YAML.parse(yaml);
    return { fields: typeof value === "object" && value !== null ? { ...value } : {} };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

export const skillFile = (path: string, text: string): SkillFile => {
  const block = frontmatter.exec(text)?.[1];
  if (block === undefined) return broken("missing YAML frontmatter delimited by ---");
  const yaml = parsed(block);
  if (typeof yaml === "string") return broken(`invalid YAML: ${yaml}`);
  const { fields } = yaml;
  const name = oneLine(fields.name);
  if (name === "") return broken("missing field `name`");
  const description = oneLine(fields.description);
  if (description === "") return broken("missing field `description`");
  if (fields["disable-model-invocation"] === true) return { _tag: "Hidden", name };
  return {
    _tag: "Listed",
    skill: { name, description: Array.from(description).slice(0, maxDescription).join(""), path },
  };
};
