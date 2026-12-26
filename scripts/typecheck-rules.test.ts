import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const apps = ["plugins/ui/page", "plugins/ui/desktop", "plugins/ui/mobile"];
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Runs the repo's typecheck script with its tsconfig files on the given files and returns whether it
// passed and one "<file>:<line> <diagnostic>" line per error or suggestion, where an Effect
// diagnostic is named by its rule.
const typecheck = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "typecheck-rules-"));
  roots.push(root);
  for (const app of apps) mkdirSync(join(root, app), { recursive: true });
  for (const config of [
    "package.json",
    "tsconfig.base.json",
    "tsconfig.json",
    "tsconfig.ui.json",
    ...apps.map((app) => `${app}/tsconfig.json`),
  ])
    copyFileSync(join(repo, config), join(root, config));
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
  // tsc fails a project that has no files.
  const empty = Object.fromEntries(
    [...apps, "plugins/empty-ui", "packages/empty"].map((dir) => [
      `${dir}/src/empty.ts`,
      "export {};\n",
    ]),
  );
  const all = { ...empty, ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const result = Bun.spawnSync([process.execPath, "run", "typecheck"], { cwd: root });
  const errors = result.stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const match =
        /^(.+?)\((\d+),\d+\): (?:error|suggestion) (TS\d+):.*?(?: effect\((\w+)\))?$/u.exec(line);
      return match === null ? [] : [`${match[1]}:${match[2]} ${match[4] ?? match[3]}`];
    });
  return { passed: result.exitCode === 0, errors };
};

const globals = `import * as Fs from "node:fs";
import * as Effect from "effect/Effect";
export const read = Fs.readFileSync;
export const now = () => Date.now();
export const log = () => console.log("loaded");
export const later = () => setTimeout(() => {}, 1);
export const get = () => fetch("https://example.invalid");
export const decode = Effect.gen(function* () {
  return JSON.parse("{}") as unknown;
});
`;

it("fails Node built-ins, console, Date, timers, fetch and JSON in Effect, and lets scripts/ use Node built-ins and console", () => {
  expect(
    typecheck({ "packages/kernel/src/globals.ts": globals, "scripts/globals.ts": globals }),
  ).toEqual({
    passed: false,
    errors: [
      "packages/kernel/src/globals.ts:1 nodeBuiltinImport",
      "packages/kernel/src/globals.ts:4 globalDate",
      "packages/kernel/src/globals.ts:5 globalConsole",
      "packages/kernel/src/globals.ts:6 globalTimers",
      "packages/kernel/src/globals.ts:7 globalFetch",
      "packages/kernel/src/globals.ts:9 globalJsonInEffect",
      "scripts/globals.ts:4 globalDate",
      "scripts/globals.ts:6 globalTimers",
      "scripts/globals.ts:7 globalFetch",
      "scripts/globals.ts:9 globalJsonInEffect",
    ],
  });
}, 30_000);

it("passes Effect code that reaches the clock and the console through Effect", () => {
  expect(
    typecheck({
      "packages/kernel/src/clock.ts": `import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
export const stamp = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  yield* Effect.log("stamped", now);
  return now;
});
`,
      "scripts/tool.ts": `import * as Fs from "node:fs";\nconsole.log(Fs.existsSync("."));\n`,
    }),
  ).toEqual({ passed: true, errors: [] });
}, 30_000);

it("fails an Effect suggestion", () => {
  expect(
    typecheck({
      "packages/kernel/src/some.ts": `import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
export const some = Effect.map(Effect.succeed(1), Option.some);
`,
    }),
  ).toEqual({ passed: false, errors: ["packages/kernel/src/some.ts:3 mapSomeToAsSome"] });
}, 30_000);

it("fails an Effect suggestion in the desktop app, which has a tsconfig of its own", () => {
  expect(
    typecheck({
      "packages/kernel/src/count.ts": "export const count: number = 1;\n",
      "plugins/ui/desktop/src/some.ts": `import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
export const some = Effect.map(Effect.succeed(1), Option.some);
`,
    }),
  ).toEqual({ passed: false, errors: ["plugins/ui/desktop/src/some.ts:3 mapSomeToAsSome"] });
}, 30_000);

it("fails an Effect suggestion in the shared front end, which has a tsconfig of its own", () => {
  expect(
    typecheck({
      "packages/kernel/src/count.ts": "export const count: number = 1;\n",
      "plugins/ui/page/src/some.ts": `import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
export const some = Effect.map(Effect.succeed(1), Option.some);
`,
    }),
  ).toEqual({ passed: false, errors: ["plugins/ui/page/src/some.ts:3 mapSomeToAsSome"] });
}, 30_000);

it("fails an Effect suggestion in the phone app, which has a tsconfig of its own", () => {
  expect(
    typecheck({
      "packages/kernel/src/count.ts": "export const count: number = 1;\n",
      "plugins/ui/mobile/src/some.ts": `import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
export const some = Effect.map(Effect.succeed(1), Option.some);
`,
    }),
  ).toEqual({ passed: false, errors: ["plugins/ui/mobile/src/some.ts:3 mapSomeToAsSome"] });
}, 30_000);

it("passes a flatMap whose ternary keeps its value or fails", () => {
  expect(
    typecheck({
      "packages/kernel/src/positive.ts": `import * as Effect from "effect/Effect";
export const positive = (x: Effect.Effect<number>) =>
  Effect.flatMap(x, (n) => (n > 0 ? Effect.succeed(n) : Effect.fail("no")));
`,
    }),
  ).toEqual({ passed: true, errors: [] });
}, 30_000);

it("typechecks .tsx files", () => {
  expect(
    typecheck({
      "packages/kernel/src/count.ts": "export const count: number = 1;\n",
      "packages/kernel/src/view.tsx": 'export const label: number = "one";\n',
    }),
  ).toEqual({ passed: false, errors: ["packages/kernel/src/view.tsx:1 TS2322"] });
}, 30_000);

it("checks a UI plugin with the browser's types, as pico checks a user's when it starts", () => {
  const drawing = (part: string) => ({
    "plugins/clock-ui/src/ui.ts": `export const image = (data: Uint8Array) => new Blob([${part}]);\n`,
  });
  expect(typecheck(drawing("data")).passed).toBe(false);
  expect(typecheck(drawing("new Uint8Array(data)")).passed).toBe(true);
}, 30_000);
