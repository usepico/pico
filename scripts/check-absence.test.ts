import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const script = join(import.meta.dirname, "check-absence.ts");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]): void => {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
};

const commit = (root: string, files: Record<string, string | null>): void => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    if (text === null) rmSync(join(root, path));
    else writeFileSync(join(root, path), text);
  }
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "change");
};

// Runs `bun scripts/check-absence.ts base` in a repo whose base commit holds base and whose HEAD
// commit writes head over it, deleting each file whose text is null.
const absence = (base: Record<string, string>, head: Record<string, string | null>) => {
  const root = mkdtempSync(join(tmpdir(), "check-absence-"));
  roots.push(root);
  git(root, "init", "-q");
  commit(root, { "catchwire.toml": 'catalogs = ["packages/*/test/mutants/*.toml"]\n', ...base });
  git(root, "tag", "base");
  commit(root, head);
  const run = spawnSync(process.execPath, [script, "base"], { cwd: root, encoding: "utf8" });
  return { exit: run.status, problems: run.stderr.split("\n").filter((line) => line !== "") };
};

const hooks = (last: string) => `export const Stage = {
  order: [
    { stage: "init", rule: "Prepares what later handlers rely on." },
    { stage: "filter", rule: "Only removes from the value." },
    ${last}
  ],
} as const;
export type Stage = (typeof Stage.order)[number]["stage"];
export const check = (value: string): boolean => value.length > 0;
`;

const action = (fields: string) => `export interface Handler {
  readonly run: () => string;
${fields}}
`;

const existing = `[[mutant]]
id = 'kernel-api: a handler runs nothing'
file = 'packages/kernel-api/src/action.ts'
find = '  readonly run: () => string;'
replace = ''
catcher = { test = 'packages/kernel-api/src/action.test.ts', title = 'runs' }
`;

const mutant = (id: string, file: string, find: string, replace: string) => `
[[mutant]]
id = '${id}'
file = '${file}'
find = '''${find}'''
replace = '''${replace}'''
catcher = { test = 'packages/kernel-api/src/action.test.ts', title = 'runs' }
`;

const fix =
  "delete it: a change that deletes something adds no test or mutant that checks it stays gone.";

it("fails a @ts-expect-error test or a mutant that names what the change removed, as #121's check stage had", () => {
  const renderField = "  readonly render?: (output: string) => string;\n";
  expect(
    absence(
      {
        "packages/kernel-api/src/hooks.ts": hooks(
          '{ stage: "check", rule: "Returns the value unchanged, or fails." },',
        ),
        "packages/kernel-api/src/action.ts": action(renderField),
        "packages/kernel-api/test/mutants/types.toml": existing,
        "packages/kernel-api/test/types/action.type-test.ts": `export const labelled = handler({
  // @ts-expect-error a handler takes no options beyond run
  label: "x",
});
`,
        "plugins/rewind/src/old field.ts": "export const removedField = 1;\n",
      },
      {
        "packages/kernel-api/src/hooks.ts": hooks(
          '{ stage: "final", rule: "Sees the value every earlier stage produced." },',
        ),
        "packages/kernel-api/src/action.ts": action(""),
        "packages/kernel-api/test/types/action.type-test.ts": `export const labelled = handler({
  // @ts-expect-error a handler takes no options beyond run
  render: (output: string) => output,
});
`,
        "plugins/rewind/src/old field.ts": null,
        "plugins/rewind/src/rewind spec.test.ts": `// @ts-expect-error the field is gone
rewind.removedField;
`,
        "packages/kernel-api/test/types/handlers.type-test.ts": `export const finalStage = Hooks.on(text, Effect.succeed, { stage: "final" });
export const checkStage = Hooks.on(
  text,
  Effect.succeed,
  // @ts-expect-error handler options: check, the old name of final
  { stage: "check" },
);
`,
        "packages/kernel-api/test/mutants/types.toml":
          existing +
          mutant(
            "kernel-api: Stage keeps check beside final",
            "packages/kernel-api/src/hooks.ts",
            'export type Stage = (typeof Stage.order)[number]["stage"];',
            'export type Stage = (typeof Stage.order)[number]["stage"] | "check";',
          ) +
          mutant(
            "kernel-api: render comes back on handlers",
            "packages/kernel-api/src/action.ts",
            "  readonly run: () => string;\n",
            `  readonly run: () => string;\n${renderField}`,
          ),
      },
    ),
  ).toStrictEqual({
    exit: 1,
    problems: [
      `packages/kernel-api/test/mutants/types.toml:8 mutant 'kernel-api: Stage keeps check beside final' names \`"check"\`, which this change removed from the source code; ${fix}`,
      `packages/kernel-api/test/mutants/types.toml:15 mutant 'kernel-api: render comes back on handlers' names \`render\`, \`output\`, which this change removed from the source code; ${fix}`,
      `packages/kernel-api/test/types/action.type-test.ts:2 @ts-expect-error test names \`render\`, \`output\`, which this change removed from the source code; ${fix}`,
      `packages/kernel-api/test/types/handlers.type-test.ts:5 @ts-expect-error test names \`"check"\`, which this change removed from the source code; ${fix}`,
      `plugins/rewind/src/rewind spec.test.ts:1 @ts-expect-error test names \`removedField\`, which this change removed from the source code; ${fix}`,
    ],
  });
});

it("passes tests and mutants that name what still lives in the source code or was never in it, words in comments, mutants the change kept or moved, mutants of other files, and a replace that starts inside a string", () => {
  expect(
    absence(
      {
        "packages/kernel-api/src/hooks.ts": hooks(""),
        "plugins/rewind/src/index.ts": `export const hide = { stage: "filter" };
export const limit = 5;
export const description = "Rewinds the session to an input.";
export const legacyPrompt = 1;
export const agent = "omp";
export const count = (users: ReadonlyArray<string>) => users.length;
`,
        "plugins/rewind/src/mode.ts":
          'export const mode = "full";\nexport const fallback = "lean";\n',
        "packages/kernel-api/test/mutants/mode.toml": mutant(
          "rewind: the lean mode",
          "plugins/rewind/src/mode.ts",
          '"full"',
          '"lean"',
        ),
        "plugins/rewind/README.md": "Pass legacyOption to keep the old entries.\n",
        "packages/kernel-api/test/mutants/rewind.toml": mutant(
          "rewind: a second export",
          "plugins/rewind/src/index.ts",
          "export const hide",
          "export const legacyPrompt = 2;\nexport const hide",
        ),
      },
      {
        "plugins/rewind/src/index.ts": `export const hide = { stage: "init" };
export const limit = 6;
export const description = "Rewinds the conversation to before one of its inputs.";
export const auth = (home: string) => \`\${home}/.omp/agent/agent.db\`;
`,
        "plugins/rewind/README.md": "Rewinds a conversation.\n",
        "plugins/rewind/src/base.md": "Rewind.\n",
        "plugins/rewind/src/rewind.test.ts": `// @ts-expect-error legacyOption is no option
rewind({ legacyOption: true, stage: "filter" });
// @ts-expect-error users must include a name
addUser({ name: 1 });
`,
        "plugins/rewind/src/mode.ts":
          'export const mode = "full";\nexport const fallback = "full";\n',
        "packages/kernel-api/test/mutants/mode.toml": null,
        "packages/rewind/test/mutants/mode.toml": mutant(
          "rewind: the lean mode",
          "plugins/rewind/src/mode.ts",
          '"full"',
          '"lean"',
        ),
        "packages/kernel-api/test/mutants/rewind.toml":
          mutant(
            "rewind: a second export",
            "plugins/rewind/src/index.ts",
            "export const hide",
            "export const legacyPrompt = 2;\nexport const hide",
          ) +
          mutant(
            "rewind: hides in filter",
            "plugins/rewind/src/index.ts",
            '{ stage: "init" }',
            '{ stage: "filter" }',
          ) +
          mutant("rewind: the limit is 7", "plugins/rewind/src/index.ts", "= 6", "= 7") +
          mutant("rewind: the limit is 5 again", "plugins/rewind/src/index.ts", "= 6", "= 5") +
          mutant(
            "rewind: the old description",
            "plugins/rewind/src/index.ts",
            '"Rewinds the conversation to before one of its inputs."',
            '"Rewinds the session to an input."',
          ) +
          mutant(
            "rewind: auth outside the agent directory",
            "plugins/rewind/src/index.ts",
            "/.omp/agent/agent.db`",
            "/.omp/agent.db`",
          ) +
          mutant("rewind: the prompt", "plugins/rewind/src/base.md", "Rewind.", "legacyPrompt"),
      },
    ),
  ).toStrictEqual({ exit: 0, problems: [] });
});
