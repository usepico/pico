import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkSessionData, storingPlugins } from "./check-session-data.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>, exemptions: Record<string, string> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "check-session-data-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkSessionData(root, Object.keys(files), exemptions);
};

const stores = `import { Paths } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
const dir = yield* Paths.data;
`;
const registers = `Hooks.on(LoopApi.hooks.deleted, (value) => Effect.succeed(value), { stage: "extend" });\n`;
const notes = "plugins/notes/src/index.ts";

it("fails a plugin that stores data and uses SessionId but registers no handler, naming it, where it stores and what to do", () => {
  expect(check({ [notes]: stores })).toEqual([
    expect.stringMatching(
      /^plugins\/notes stores data \(plugins\/notes\/src\/index\.ts:3\) and uses SessionId, but registers no handler of pico\/loop's deleted hook.*Hooks\.on\(LoopApi\.hooks\.deleted, \.\.\.\).*add it to exempt in scripts\/check-session-data\.ts with the reason/u,
    ),
  ]);
});

it("passes the same plugin once any of its files registers a handler of the deleted hook", () => {
  expect(check({ [notes]: stores, "plugins/notes/src/cleanup.ts": registers })).toEqual([]);
});

it("fails a plugin that only names the hook in a comment or a string", () => {
  const mention = `// Hooks.on(LoopApi.hooks.deleted, ...) is not registered yet\nconst text = "Hooks.on(LoopApi.hooks.deleted, handler)";\n`;
  expect(check({ [notes]: stores + mention })).toHaveLength(1);
});

it("fails a plugin that passes the hook to something other than Hooks.on", () => {
  expect(
    check({
      [notes]: stores + "record(LoopApi.hooks.deleted);\nHooks.off(LoopApi.hooks.deleted);\n",
    }),
  ).toHaveLength(1);
});

it("fails a plugin whose handler is of another hook", () => {
  const other = `Hooks.on(LoopApi.hooks.archived, (value) => Effect.succeed(value));\n`;
  expect(check({ [notes]: stores + other })).toHaveLength(1);
});

it("fails a plugin that stores through an import alias of Paths, and passes one that registers through aliases of Hooks and LoopApi", () => {
  const aliasedStorage = `import { Paths as PluginPaths } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
const dir = yield* PluginPaths.data;
`;
  const aliasedHandler = `import { Hooks as H } from "@usepico/kernel-api";
import { LoopApi as Loop } from "@usepico/loop/api";
H.on(Loop.hooks.deleted, (value) => Effect.succeed(value));
`;
  expect(check({ [notes]: aliasedStorage })).toHaveLength(1);
  expect(check({ [notes]: aliasedStorage + aliasedHandler })).toEqual([]);
});

const sessionIdImport = `import type { SessionId } from "@usepico/transcript/api";\n`;

const storageSpellings: Array<[string, string]> = [
  ["Paths.data", `${sessionIdImport}Paths.data;\n`],
  ["Sqlite.open", `${sessionIdImport}Sqlite.open(file);\n`],
  ["an import alias of Paths", `import { Paths as P } from "k";\n${sessionIdImport}P.data;\n`],
  [
    "an import alias of Sqlite",
    `import { Sqlite as DB } from "k";\n${sessionIdImport}DB.open(file);\n`,
  ],
  [
    "a namespace import of Paths",
    `import * as Kernel from "k";\n${sessionIdImport}Kernel.Paths.data;\n`,
  ],
  [
    "a namespace import of Sqlite",
    `import * as Kernel from "k";\n${sessionIdImport}Kernel.Sqlite.open(file);\n`,
  ],
  ["brackets on Paths", `${sessionIdImport}Paths["data"];\n`],
  ["brackets on Sqlite", `${sessionIdImport}Sqlite["open"](file);\n`],
  [
    "a namespace import of Transcript and an alias of another SessionId",
    `import type * as Transcript from "t";\nimport type { ChatSessionId as SessionId } from "c";\nPaths.data;\nconst id: Transcript.SessionId = x;\n`,
  ],
  [
    "an aliased SessionId",
    `import type { SessionId as Id } from "t";\nPaths.data;\nconst id: Id = x;\n`,
  ],
];

it("reads storage through every spelling of Paths.data and Sqlite.open", () => {
  for (const [name, text] of storageSpellings)
    expect(check({ [notes]: text }), name).toHaveLength(1);
});

const registrationSpellings: Array<[string, string]> = [
  ["dotted names", `Hooks.on(LoopApi.hooks.deleted, h);\n`],
  ["import aliases", `import { Hooks as H, LoopApi as L } from "k";\nH.on(L.hooks.deleted, h);\n`],
  [
    "namespace imports",
    `import * as K from "k";\nimport * as Loop from "l";\nK.Hooks.on(Loop.LoopApi.hooks.deleted, h);\n`,
  ],
  ["brackets", `Hooks["on"](LoopApi["hooks"]["deleted"], h);\n`],
];

it("reads a registration of the deleted hook through every spelling", () => {
  for (const [name, text] of registrationSpellings)
    expect(check({ [notes]: stores + text }), name).toEqual([]);
});

it("parses TypeScript that is not JSX in a .ts file, and JSX in a .tsx file", () => {
  expect(check({ [notes]: stores + "const value = <number>raw;\n" })).toHaveLength(1);
  expect(
    check({ "plugins/notes/src/view.tsx": stores + "const view = <div>{raw}</div>;\n" }),
  ).toHaveLength(1);
});

it("does not take a name imported under the alias of another for the original", () => {
  const renamed = `import { Other as Paths } from "./other.ts";
import type { SessionId } from "@usepico/transcript/api";
Paths.data;
`;
  expect(check({ [notes]: renamed })).toEqual([]);
});

it("resolves import aliases only for objects, never for property names", () => {
  const imports = `import { openStore as open, read as data, make as on, list as hooks, gone as deleted } from "./store.ts";
import type { SessionId } from "@usepico/transcript/api";
`;
  const opens = `${imports}Sqlite.open(path);\n`;
  const registers = `Hooks.on(LoopApi.hooks.deleted, (value) => Effect.succeed(value));\n`;
  expect(check({ [notes]: opens })).toHaveLength(1);
  expect(check({ [notes]: `${imports}Paths.data;\n` })).toHaveLength(1);
  expect(check({ [notes]: opens + registers })).toEqual([]);
});

it("does not exempt a plugin named like a property of Object.prototype", () => {
  expect(check({ "plugins/constructor/src/index.ts": stores })).toHaveLength(1);
});

it("recognizes storage by Sqlite.open as well as Paths.data", () => {
  const opens = `import type { SessionId } from "@usepico/transcript/api";\nSqlite.open(file, {});\n`;
  expect(check({ [notes]: opens })).toHaveLength(1);
});

it("passes a plugin that stores nothing, and one that stores data for no session", () => {
  expect(
    check({
      [notes]: `import type { SessionId } from "@usepico/transcript/api";\n`,
      "plugins/cache/src/index.ts": `const dir = yield* Paths.data;\n`,
    }),
  ).toEqual([]);
});

it("reads storage and SessionId in code, not in a comment or a string", () => {
  expect(
    check({
      [notes]: `// Paths.data and SessionId\nconst text = "Sqlite.open SessionId Paths.data";\n`,
    }),
  ).toEqual([]);
});

it("reads only the source of plugins/<dir>/src, not its tests or helpers under test/", () => {
  expect(
    check({
      "plugins/notes/src/index.test.ts": stores,
      "plugins/notes/test/host.ts": stores,
      "plugins/notes/README.md": stores,
    }),
  ).toEqual([]);
});

it("passes an exempt plugin that still stores session data and registers no handler", () => {
  expect(check({ [notes]: stores }, { notes: "its rows go with the session" })).toEqual([]);
});

it("fails a stale exemption: the plugin registers a handler, no longer stores session data, or no longer exists", () => {
  const exemptions = { notes: "a reason", gone: "a reason" };
  expect(check({ [notes]: stores + registers }, exemptions)).toEqual([
    expect.stringContaining(
      "plugins/notes is exempt in scripts/check-session-data.ts but registers a handler",
    ),
    expect.stringContaining(
      "scripts/check-session-data.ts exempts plugins/gone, which has no source",
    ),
  ]);
  expect(check({ [notes]: "export const a = 1;\n" }, { notes: "a reason" })).toEqual([
    expect.stringContaining(
      "plugins/notes is exempt in scripts/check-session-data.ts but no longer stores data with a SessionId",
    ),
  ]);
});

it("names each failing plugin in order", () => {
  const problems = check({ "plugins/b/src/index.ts": stores, "plugins/a/src/index.ts": stores });
  expect(problems.map((problem) => problem.split(" ")[0])).toEqual(["plugins/a", "plugins/b"]);
});

it("lists the plugins that store data and use SessionId, sorted, whether or not they register a handler", () => {
  const files: Record<string, string> = {
    "plugins/zeta/src/index.ts": stores + registers,
    "plugins/alpha/src/index.ts": stores,
    "plugins/settings/src/index.ts": stores.replace(
      "import type { SessionId }",
      "import type { Other }",
    ),
    "plugins/pure/src/index.ts": 'import type { SessionId } from "@usepico/transcript/api";\n',
    "plugins/alpha/src/index.test.ts": "",
  };
  const root = mkdtempSync(join(tmpdir(), "check-session-data-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  expect(storingPlugins(root, Object.keys(files))).toEqual(["alpha", "zeta"]);
});
