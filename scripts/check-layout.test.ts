import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkLayout } from "./check-layout.ts";
import { withReadmes } from "./test/readmes.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const checkAsIs = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "check-layout-"));
  roots.push(root);
  const all = { "package.json": `{ "workspaces": ["packages/*"] }`, ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

const readme = "# @usepico/x\n\nIt does a thing.\n";
const oldReadme = (blank: number) => `# @usepico/x\n${"\n".repeat(blank)}Owns: a thing.\n`;

const check = (files: Record<string, string>) => checkAsIs(withReadmes(files));

describe("schema SQL", () => {
  it("fails schema SQL outside migrations/, as 9b611b3's core store.ts had", () => {
    expect(
      check({
        "packages/kernel/src/store.ts": `export const make = (sql: any, name: string) => [
  sql\`CREATE TABLE sessions (id TEXT PRIMARY KEY) STRICT\`,
  sql\`create unique index by_id on sessions (id)\`,
  sql\`ALTER TABLE sessions ADD COLUMN cwd TEXT\`,
  sql\`DROP
    VIEW recent\`,
  sql\`CREATE TEMP TRIGGER t AFTER INSERT ON sessions BEGIN SELECT 1; END\`,
  sql\`create table entries (seq INTEGER)\`,
  sql\`create table if not exists main."entries" (seq INTEGER)\`,
  sql\`DROP TABLE IF EXISTS \${name};\`,
  "CREATE TABLE \`sessions\` (id INTEGER)",
  sql\`create index \\\`by_seq\\\` on entries (seq)\`,
  "DROP TABLE 'old';",
];
`,
      }),
    ).toEqual([
      "packages/kernel/src/store.ts:2 has schema SQL (CREATE TABLE); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:3 has schema SQL (create unique index); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:4 has schema SQL (ALTER TABLE); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:5 has schema SQL (DROP VIEW); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:7 has schema SQL (CREATE TEMP TRIGGER); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:8 has schema SQL (create table); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:9 has schema SQL (create table); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:10 has schema SQL (DROP TABLE); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:11 has schema SQL (CREATE TABLE); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:12 has schema SQL (create index); write it in a migration under a migrations/ directory.",
      "packages/kernel/src/store.ts:13 has schema SQL (DROP TABLE); write it in a migration under a migrations/ directory.",
    ]);
  });

  it("passes schema SQL under migrations/ and in test code, and comments, queries and UI text anywhere", () => {
    const create = "export const up = `CREATE TABLE sessions (id TEXT PRIMARY KEY) STRICT`;\n";
    expect(
      check({
        "packages/kernel/src/migrations/0001-transcript.ts": create,
        "packages/kernel/src/pico-db.test.ts": create,
        "packages/kernel/test/schema.ts": create,
        "packages/kernel/src/store.ts":
          "export const read = `SELECT seq FROM entries WHERE kind = 'input' ORDER BY seq`;\n",
        "packages/kernel/src/rows.ts":
          "// CREATE TABLE notes (id TEXT) belongs in a migration\n/* DROP INDEX by_seq; */\nexport const a = 1;\n",
        "packages/kernel/src/labels.ts":
          'export const labels = ["Create view", "Drop index", "create table of contents", "alter table"];\n',
      }),
    ).toEqual([]);
  });
});

describe("owned imports", () => {
  it("fails a value import of an owned module outside its owners, as 9b611b3's core store.ts and layer.ts had", () => {
    expect(
      check({
        "packages/kernel/src/store.ts": `import * as Migrator from "effect/sql/Migrator";
export { make } from "effect/sql/Migrator";
export const later = () => import("effect/sql/Migrator");
export const quoted = () => import(\`effect/sql/Migrator\`);
`,
        "packages/kernel/src/layer.ts": `import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";\n`,
        "packages/kernel/src/reader.ts": `import { layer, type SqliteClientConfig } from "@effect/sql-sqlite-bun/SqliteClient";\n`,
      }),
    ).toEqual([
      "packages/kernel/src/layer.ts:1 imports @effect/sql-sqlite-bun/SqliteClient, which only database.ts may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
      "packages/kernel/src/reader.ts:1 imports @effect/sql-sqlite-bun/SqliteClient, which only database.ts may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
      "packages/kernel/src/store.ts:1 imports effect/sql/Migrator, which only migrate.ts or files under migrations/ may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
      "packages/kernel/src/store.ts:2 imports effect/sql/Migrator, which only migrate.ts or files under migrations/ may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
      "packages/kernel/src/store.ts:3 imports effect/sql/Migrator, which only migrate.ts or files under migrations/ may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
      "packages/kernel/src/store.ts:4 imports effect/sql/Migrator, which only migrate.ts or files under migrations/ may import as a value; move this code there, or import its types only (the owner table in scripts/check-layout.ts).",
    ]);
  });

  it("passes owners, type-only imports and test code, as 624370b's core does", () => {
    expect(
      check({
        "packages/kernel/src/migrate.ts": `import * as Migrator from "effect/sql/Migrator";\n`,
        "packages/kernel/src/migrations/0001-transcript.ts": `import * as Migrator from "effect/sql/Migrator";\n`,
        "packages/kernel/src/database.ts": `import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";\n`,
        "packages/kernel/src/layer.ts": `import type * as Migrator from "effect/sql/Migrator";
import { type SqliteClientConfig } from "@effect/sql-sqlite-bun/SqliteClient";
export type { MigrationError } from "effect/sql/Migrator";
export { type Migration, type ResolvedMigration } from "effect/sql/Migrator";
`,
        "packages/kernel/src/pico-db.test.ts": `import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";\n`,
        "packages/kernel/test/open.ts": `import * as Migrator from "effect/sql/Migrator";\n`,
      }),
    ).toEqual([]);
  });
});

describe("package.json", () => {
  it("fails an imports field and a pattern in an exports key or target", () => {
    expect(
      check({
        "plugins/daemon/package.json": `{ "name": "@usepico/daemon", "imports": { "#store": "./src/store.ts" } }`,
        "plugins/notes/package.json": `{ "name": "@usepico/notes", "exports": { ".": "./src/main.ts", "./*": "./src/*.ts" } }`,
        "plugins/web/package.json": `{ "name": "@usepico/web", "exports": { "./internal": { "import": ["./src/*.ts"] } } }`,
        "plugins/cli/package.json": `{ "name": "@usepico/cli", "exports": { ".": { "import": "./src/main.ts" } } }`,
      }),
    ).toEqual([
      'plugins/daemon/package.json has an "imports" field, whose #names reach files around the package\'s exports; import each file by a relative path or through an exports entry.',
      "plugins/notes/package.json exports the pattern ./*, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
      "plugins/notes/package.json exports the pattern ./src/*.ts, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
      "plugins/web/package.json exports the pattern ./src/*.ts, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
    ]);
  });
});

describe("migrations", () => {
  it("fails a migrations/ directory with a second migration, also in a subdirectory, and one whose migration is not 0001-<name>.ts", () => {
    expect(
      check({
        "plugins/jobs/src/migrations/0001-jobs.ts": "export default [];\n",
        "plugins/jobs/src/migrations/0002-x.ts": "export default [];\n",
        "plugins/notes/src/migrations/0002-notes.ts": "export default [];\n",
        "plugins/tasks/src/migrations/0001-tasks.ts": "export default [];\n",
        "plugins/tasks/src/migrations/migrations/0001-inner.ts": "export default [];\n",
        "plugins/todo/src/migrations/0001-todo.ts": "export default [];\n",
        "plugins/todo/src/migrations/more/0002-x.ts": "export default [];\n",
      }),
    ).toEqual([
      "plugins/jobs/src/migrations holds 0001-jobs.ts, 0002-x.ts; a migrations/ directory holds exactly one file, 0001-<name>.ts. Edit 0001 in place: pico keeps no compatibility before its first release.",
      "plugins/notes/src/migrations holds 0002-notes.ts; a migrations/ directory holds exactly one file, 0001-<name>.ts. Edit 0001 in place: pico keeps no compatibility before its first release.",
      "plugins/tasks/src/migrations holds 0001-tasks.ts, migrations/0001-inner.ts; a migrations/ directory holds exactly one file, 0001-<name>.ts. Edit 0001 in place: pico keeps no compatibility before its first release.",
      "plugins/todo/src/migrations holds 0001-todo.ts, more/0002-x.ts; a migrations/ directory holds exactly one file, 0001-<name>.ts. Edit 0001 in place: pico keeps no compatibility before its first release.",
    ]);
  });

  it("passes one 0001-<name>.ts in each migrations/ directory", () => {
    expect(
      check({
        "plugins/jobs/src/migrations/0001-jobs.ts": "export default [];\n",
        "plugins/notes/src/migrations/0001-notes.ts": "export default [];\n",
      }),
    ).toEqual([]);
  });
});

describe("package versions", () => {
  it("fails a package.json with a version field", () => {
    expect(
      check({
        "plugins/jobs/package.json": `{ "name": "@usepico/jobs", "version": "0.1.0" }`,
        "packages/kernel-api/package.json": `{ "name": "@usepico/kernel-api", "version": "0.1.0", "private": true }`,
      }),
    ).toEqual([
      'packages/kernel-api/package.json has a "version" field; delete it: pico keeps no compatibility before its first release, so its packages carry no version.',
      'plugins/jobs/package.json has a "version" field; delete it: pico keeps no compatibility before its first release, so its packages carry no version.',
    ]);
  });

  it("passes a package.json without a version field", () => {
    expect(
      check({
        "plugins/jobs/package.json": `{ "name": "@usepico/jobs", "private": true }`,
        "packages/kernel-api/package.json": `{ "name": "@usepico/kernel-api", "dependencies": { "effect": "4.2.0" } }`,
      }),
    ).toEqual([]);
  });

  it("fails a Cargo.toml whose [package] table has a version", () => {
    expect(
      check({
        "packages/launcher/Cargo.toml": `[package]\nname = "pico-launcher"\nversion = "0.1.0"\nedition = "2024"\n`,
        "packages/helper/Cargo.toml": `# helper\n[package]\nname = "helper"\nauthors = ["a"]\ninclude = [\n  "src",\n]\n  version = "0.2.0"\n\n[dependencies]\nlibc = "0.2"\n`,
        "packages/commented/Cargo.toml": `[package] # package definition\nname = "commented"\nversion = "0.1.0"\n`,
        "packages/indented/Cargo.toml": `  [ package ]\nname = "indented"\nversion = "0.1.0"\n`,
        "packages/crlf/Cargo.toml": `[package]\r\nname = "crlf"\r\nversion = "0.1.0"\r\n`,
        "packages/inherited/Cargo.toml": `[package]\nname = "inherited"\nversion.workspace=true\n`,
      }),
    ).toEqual(
      ["commented", "crlf", "helper", "indented", "inherited", "launcher"].map(
        (name) =>
          `packages/${name}/Cargo.toml has a version in its [package] table; delete it: pico keeps no compatibility before its first release, so its packages carry no version.`,
      ),
    );
  });

  it("passes a Cargo.toml whose version keys sit outside its [package] table", () => {
    expect(
      check({
        "Cargo.toml": `[workspace]\nmembers = ["packages/launcher"]\n`,
        "packages/launcher/Cargo.toml": `[package]\nname = "pico-launcher"\nedition = "2024"\n\n[package.metadata.release]\nversion = "1"\n\n[dependencies]\nhumantime = { version = "2" }\n\n[dependencies.libc]\nversion = "0.2"\n`,
      }),
    ).toEqual([]);
  });
});

describe("file names", () => {
  it.each(["errors.ts", "utils.ts", "helpers.ts", "types.ts", "common.ts", "shared.ts", "misc.ts"])(
    "fails source code in a file named %s",
    (name) => {
      expect(check({ [`packages/kernel/src/${name}`]: "export const a = 1;\n" })).toEqual([
        `packages/kernel/src/${name}: a file named ${name} collects unrelated definitions; move each definition to the file of the concept it describes.`,
      ]);
    },
  );

  it("passes those names for test helpers and test files, and names that only contain them", () => {
    expect(
      check({
        "packages/kernel/test/helpers.ts": "export const a = 1;\n",
        "packages/kernel/src/types.test.ts": "export const a = 1;\n",
        "packages/kernel/src/error-codes.ts": "export const a = 1;\n",
        "scripts/mutants/types.ts": "export default [];\n",
      }),
    ).toEqual([
      "scripts/mutants/types.ts: a file named types.ts collects unrelated definitions; move each definition to the file of the concept it describes.",
    ]);
  });
});

describe("never fields", () => {
  it("fails a field typed never in source code, as c5ed598's Plugin.define options had", () => {
    expect(
      check({
        "packages/kernel-api/src/plugin.ts": `export interface Options {
  readonly setup: () => void;
  readonly optional?: never;
}
export type Spec = { name: string; "legacy-name": never };
`,
      }),
    ).toEqual([
      "packages/kernel-api/src/plugin.ts:3 has a field typed never (readonly optional?: never;); delete the field: a type does not need to reject a field no caller passes.",
      'packages/kernel-api/src/plugin.ts:5 has a field typed never ("legacy-name": never); delete the field: a type does not need to reject a field no caller passes.',
    ]);
  });

  it("passes never fields in test code, a field typed never and otherwise in one file, and never in other positions", () => {
    const field = "export interface Options { readonly optional?: never }\n";
    expect(
      check({
        "packages/kernel-api/src/plugin.test.ts": field,
        "packages/kernel-api/test/types/specs.type-test.ts": field,
        "plugins/rewind/src/rewind.type-test.ts": field,
        "packages/kernel-api/src/effects.ts": `export type Run = Effect<void, never>;
export type Pick<K> = K extends string ? K : never;
export interface Fails { readonly fail: () => never; readonly items: ReadonlyArray<never> }
`,
        "packages/kernel-api/src/action.ts": `interface CallSpec { readonly timeout?: Duration; readonly stream?: false }
interface StreamSpec { readonly stream: true; readonly timeout?: never }
interface CommandSpec { readonly "stream"?: never }
`,
      }),
    ).toEqual([]);
  });
});

describe("READMEs", () => {
  const format =
    '"# @usepico/<dir>", what it does, a concrete example, "## How it behaves" and, when needed, "## Watch out", in at most 300 words and 40 per paragraph, list item or table row (AGENTS.md "Plugin READMEs")';
  const words = (count: number) => Array.from({ length: count }, () => "word").join(" ");
  const prose = (count: number) =>
    Array.from({ length: Math.ceil(count / 40) }, (_, at) =>
      words(Math.min(40, count - at * 40)),
    ).join("\n\n");
  const w4 = "word word word word";
  const named = (body: string) => `# @usepico/x\n\nIt does a thing.\n\n${body}\n`;

  it("fails a directory under packages/ or plugins/ that holds a file but no README.md, and a README.md with an Owns: line on any line, short or long", () => {
    expect(
      checkAsIs({
        "plugins/rewind/src/index.ts": "export const a = 1;\n",
        "packages/kernel/package.json": `{ "name": "@usepico/kernel" }`,
        "packages/kernel/README.md": oldReadme(0),
        "plugins/loop/README.md": `${oldReadme(30)}\n${words(500)}\n`,
      }),
    ).toEqual([
      `packages/kernel/README.md has an "Owns:" line, which only the old format had; write it in the new format: ${format}.`,
      `plugins/loop/README.md has an "Owns:" line, which only the old format had; write it in the new format: ${format}.`,
      `plugins/rewind has no README.md; write plugins/rewind/README.md as ${format}.`,
    ]);
  });

  it("asks the desktop app in plugins/ui/desktop for a README.md of its own, and not plugins/ui", () => {
    const file = "plugins/ui/desktop/src/page/page.ts";
    expect([
      checkAsIs({ [file]: "export const a = 1;\n" }),
      checkAsIs({ [file]: "export const a = 1;\n", "plugins/ui/desktop/README.md": readme }),
    ]).toEqual([
      [`plugins/ui/desktop has no README.md; write plugins/ui/desktop/README.md as ${format}.`],
      [],
    ]);
  });

  it("asks the front end apps share in plugins/ui/page for a README.md of its own", () => {
    expect(checkAsIs({ "plugins/ui/page/src/roots.ts": "export const a = 1;\n" })).toEqual([
      `plugins/ui/page has no README.md; write plugins/ui/page/README.md as ${format}.`,
    ]);
  });

  it("passes a README.md in the new format, and files outside a directory under packages/ or plugins/", () => {
    expect(
      checkAsIs({
        "plugins/rewind/src/index.ts": "export const a = 1;\n",
        "plugins/rewind/README.md": readme,
        "packages/sqlite/README.md": readme.trimEnd(),
        "scripts/check.ts": "export const a = 1;\n",
        "apps/web/index.ts": "export const a = 1;\n",
        "packages/notes.md": "notes\n",
      }),
    ).toEqual([]);
  });

  it("counts every word of a new-format README.md toward 300, code and tables included, and names the file, the count and the limit", () => {
    const at = (total: number) =>
      checkAsIs({
        "plugins/rewind/src/index.ts": "export const a = 1;\n",
        "plugins/rewind/README.md": named(
          [
            `\`\`\`ts\n${words(100)}\n\`\`\``,
            `| a | b |\n| --- | --- |\n| ${words(20)} | ${words(10)} |`,
            `- ${words(10)}`,
            prose(total - 148),
          ].join("\n\n"),
        ),
      });
    expect([at(300), at(301)]).toEqual([
      [],
      [`plugins/rewind/README.md has 301 words; cut it to 300: ${format}.`],
    ]);
  });

  it("limits a paragraph, a list item, a nested list item and a table row of a new-format README.md to 40 words, and a fenced block to none", () => {
    const check40 = (body: string) =>
      checkAsIs({
        "plugins/rewind/src/index.ts": "export const a = 1;\n",
        "plugins/rewind/README.md": named(body),
      });
    const wrapped = (count: number) => `${words(count - 1)}\n${words(1)}`;
    expect([
      check40(wrapped(40)),
      check40(`- ${wrapped(40)}`),
      check40(`- one\n  - ${wrapped(40)}`),
      check40(`| a | b |\n| --- | --- |\n| ${words(20)} | ${words(20)} |`),
      check40(`\`\`\`\n${words(80)}\n\`\`\``),
      check40(`- ${words(30)}\n- ${words(30)}\n\n${words(30)}\n\n${words(30)}`),
      check40(`1. ${words(30)}\n2. ${words(30)}`),
      check40(`- ${words(20)}\n\n  ${words(20)}\n\n${words(30)}`),
      check40(`- ${words(30)}\n  - ${words(30)}\n\n  ${words(10)}`),
      check40(`- one\n  - ${words(25)}\n\n  ${words(15)}`),
      check40(`\`\`\`\`\n\`\`\`\n${words(80)}\n\`\`\`\n\`\`\`\``),
      check40(`> \`\`\`\n> ${words(80)}\n> \`\`\``),
    ]).toEqual(Array.from({ length: 12 }, () => []));
    expect([
      check40(wrapped(41)),
      check40(`- ${wrapped(41)}`),
      check40(`- one\n  - ${wrapped(41)}`),
      check40(`| a | b |\n| --- | --- |\n| ${words(20)} | ${words(21)} |`),
      check40(`- ${words(25)}\n\n  ${words(25)}`),
      check40(`- ${words(25)}\n  - one\n\n  ${words(25)}`),
      check40(`> ${words(41)}`),
    ]).toEqual([
      [`plugins/rewind/README.md has a paragraph of 41 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a list item of 41 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a list item of 41 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a table row of 41 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a list item of 50 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a list item of 50 words ("${w4}…"); cut it to 40.`],
      [`plugins/rewind/README.md has a paragraph of 41 words ("${w4}…"); cut it to 40.`],
    ]);
  });

  it("counts a word as a token that holds a letter or a digit, so dashes, bars and arrows count nothing", () => {
    expect(
      checkAsIs({
        "plugins/rewind/src/index.ts": "export const a = 1;\n",
        "plugins/rewind/README.md": named(`- ${words(30)} → - | --- 12\n\n${prose(264)}`),
      }),
    ).toEqual([]);
  });
});
