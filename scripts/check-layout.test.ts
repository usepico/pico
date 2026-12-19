import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkLayout } from "./check-layout.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "check-layout-"));
  roots.push(root);
  const all = { "package.json": `{ "workspaces": ["packages/*"] }`, ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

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
        "plugins/desktop/package.json": `{ "name": "@usepico/desktop", "exports": { ".": "./src/main.ts", "./*": "./src/*.ts" } }`,
        "plugins/web/package.json": `{ "name": "@usepico/web", "exports": { "./internal": { "import": ["./src/*.ts"] } } }`,
        "plugins/cli/package.json": `{ "name": "@usepico/cli", "exports": { ".": { "import": "./src/main.ts" } } }`,
      }),
    ).toEqual([
      'plugins/daemon/package.json has an "imports" field, whose #names reach files around the package\'s exports; import each file by a relative path or through an exports entry.',
      "plugins/desktop/package.json exports the pattern ./*, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
      "plugins/desktop/package.json exports the pattern ./src/*.ts, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
      "plugins/web/package.json exports the pattern ./src/*.ts, which publishes every file it matches, so a test can import what the package never meant to export; list each entry by name.",
    ]);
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
interface Unrelated { readonly legacy: string }
interface Feature { readonly legacy?: never }
`,
      }),
    ).toEqual([
      "packages/kernel-api/src/plugin.ts:3 has a field typed never (readonly optional?: never;); delete the field: a type does not need to reject a field no caller passes.",
      'packages/kernel-api/src/plugin.ts:5 has a field typed never ("legacy-name": never); delete the field: a type does not need to reject a field no caller passes.',
      "packages/kernel-api/src/plugin.ts:7 has a field typed never (readonly legacy?: never); delete the field: a type does not need to reject a field no caller passes.",
    ]);
  });

  it("passes never fields in test code, a field typed never and otherwise in one union, and never in other positions", () => {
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
        "packages/kernel-api/src/action.ts": `interface SpecFields { readonly timeout?: Duration }
interface CallSpec extends SpecFields { readonly stream?: false }
interface StreamSpec extends Omit<CallSpec, "stream" | "timeout"> { readonly stream: true; readonly timeout?: never }
interface CommandSpec { readonly "stream"?: never }
type AnySpec = CallSpec | StreamSpec | CommandSpec;
`,
      }),
    ).toEqual([]);
  });
});
