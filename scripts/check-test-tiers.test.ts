import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestTiers, readDeclaration } from "./check-test-tiers.ts";
import type { Declaration } from "./check-test-tiers.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const spawning = `import { it } from "vitest";\nit("runs", () => { Bun.spawnSync(["true"]); });\n`;
const plain = `import { it } from "vitest";\nit("adds", () => {});\n`;

const declaration = (parts: Partial<Declaration> = {}): Declaration => ({
  components: {},
  tests: { "*": ["test:all"] },
  ...parts,
});

const tree = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "check-test-tiers-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return (parts: Partial<Declaration> = {}) =>
    checkTestTiers(root, Object.keys(files), declaration(parts));
};

const medium = (
  items: Record<string, { readonly tests: readonly string[]; readonly globs: readonly string[] }>,
): Partial<Declaration> => ({
  components: Object.fromEntries(Object.entries(items).map(([name, { globs }]) => [name, globs])),
  tests: {
    "*": ["test:all"],
    ...Object.fromEntries(
      Object.entries(items).map(([name, { tests }]) => [name, [`test:all ${tests.join(" ")}`]]),
    ),
  },
});

const unregistered = (test: string, what: string) =>
  `${test} spawns a process (${what}): add it to a [tests] entry of the test:all command in .shipyard/tests.toml, under a component whose globs are the code it spawns. See AGENTS.md "Tests".`;

const realTime = (test: string, what: string) =>
  `${test} is a small test that runs on the real clock (${what}): run it under TestClock with it.effect from @effect/vitest. See docs/design.md section 21.`;

it("passes plain tests, large browser tests and registered spawning tests", () => {
  const check = tree({
    "apps/a/src/plain.test.ts": plain,
    "apps/a/src/page.large.test.ts": `import * as Browser from "@pico/plugin-browser";\n`,
    "scripts/cli.test.ts": spawning,
    "scripts/cli.ts": "",
  });
  expect(
    check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.ts"] } })),
  ).toEqual([]);
});

it.each([
  ["imports the browser plugin", `import * as Browser from "@pico/plugin-browser";\n`],
  ["imports a browser plugin module", `import { x } from "@pico/plugin-browser/api";\n`],
  ["drives Electron", `import { _electron } from "playwright-core";\n`],
  [
    "drives a browser through @playwright/test",
    `import { chromium } from "@playwright/test";\nawait chromium.launch();\n`,
  ],
  ["drives a browser through a playwright subpath", `import { test } from "playwright/test";\n`],
  [
    "drives Chrome through puppeteer",
    `import puppeteer from "puppeteer-core";\nawait puppeteer.launch();\n`,
  ],
])("fails a test that %s and is not named .large.test.ts", (_, text) => {
  const check = tree({ "apps/a/src/page.test.ts": text });
  expect(check()).toEqual([
    expect.stringMatching(/^apps\/a\/src\/page\.test\.ts starts a browser or Electron \(imports /u),
  ]);
  expect(check()[0]).toContain(
    "rename it to apps/a/src/page.large.test.ts, which only a large command in .shipyard/tests.toml runs",
  );
});

it("follows relative imports into helpers under a test/ dir, but not into src", () => {
  const check = tree({
    "apps/a/test/page.test.ts": `import { open } from "./harness.ts";\n`,
    "apps/a/test/harness.ts": `export { open } from "./browser-harness.ts";\n`,
    "apps/a/test/browser-harness.ts": `import * as Browser from "@pico/plugin-browser";\nexport const open = 1;\n`,
    "apps/a/test/cli.test.ts": `import { run } from "./run.ts";\n`,
    "apps/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
    "apps/a/src/product.test.ts": `import { run } from "./product.ts";\n`,
    "apps/a/src/product.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^apps\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @pico\/plugin-browser in apps\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("apps/a/test/cli.test.ts", "uses Bun.spawn in apps/a/test/run.ts"),
  ]);
});

it.each([
  ["a .js specifier", "./browser-harness.js"],
  ["an extensionless specifier", "./browser-harness"],
])("follows a helper import written as %s to its .ts file", (_, specifier) => {
  const check = tree({
    "apps/a/test/page.test.ts": `import { open } from "${specifier}";\n`,
    "apps/a/test/browser-harness.ts": `import * as Browser from "@pico/plugin-browser";\nexport const open = 1;\n`,
    "apps/a/test/cli.test.ts": `import { run } from "${specifier.replace("browser-harness", "run")}";\n`,
    "apps/a/test/run.ts": `export const run = () => Bun.spawn(["true"]);\n`,
  });
  expect(check()).toEqual([
    expect.stringMatching(
      /^apps\/a\/test\/page\.test\.ts starts a browser or Electron \(imports @pico\/plugin-browser in apps\/a\/test\/browser-harness\.ts\)/u,
    ),
    unregistered("apps/a/test/cli.test.ts", "uses Bun.spawn in apps/a/test/run.ts"),
  ]);
});

it.each([
  ["uses Bun.spawn", `Bun.spawn(["true"]);\n`],
  ["uses Bun.spawnSync", `Bun.spawnSync(["true"]);\n`],
  ["uses Bun.$", "await Bun.$`true`;\n"],
  ["imports $ from bun", `import { $ } from "bun";\nawait $\`true\`;\n`],
  ["imports spawn from bun", `import { spawn } from "bun";\nspawn(["true"]);\n`],
  ["imports spawnSync from bun", `import { spawnSync as run } from "bun";\nrun(["true"]);\n`],
  ["imports bun as a whole", `import * as bun from "bun";\nbun.spawn(["true"]);\n`],
  ["reads Bun as a value", `const { spawnSync } = Bun;\nspawnSync(["true"]);\n`],
  ["reads Bun as a value", `const B = Bun;\nB.spawn(["true"]);\n`],
  ["reads Bun as a value", `Bun["spawn"](["true"]);\n`],
  ["uses Bun.spawnSync", `globalThis.Bun.spawnSync(["true"]);\n`],
  ["reads Bun as a value", `const { spawn } = globalThis.Bun;\nspawn(["true"]);\n`],
  ["imports node:child_process", `import { execFileSync } from "node:child_process";\n`],
  [
    "imports effect/process/ChildProcess",
    `import * as ChildProcess from "effect/process/ChildProcess";\nChildProcess.make("true");\n`,
  ],
])("fails an unregistered test that %s", (what, text) => {
  const check = tree({ "scripts/cli.test.ts": text });
  expect(check()).toEqual([unregistered("scripts/cli.test.ts", what)]);
});

it("ignores spawn calls in strings and comments, and other Bun properties", () => {
  const check = tree({
    "scripts/quoted.test.ts": `// Bun.spawn(["x"])\nconst code = 'Bun.spawnSync(["x"]); Bun.$\`x\`; const { spawn } = Bun';\nexport { code };\n`,
    "scripts/file.test.ts": `export const text = await Bun.file("x").text();\nexport const home = Bun.env.HOME;\n`,
  });
  expect(check()).toEqual([]);
});

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

it.each([
  ["Bun.spawn", `Bun.spawn(["${chrome}", "--headless"]);\n`, "spawns Google Chrome"],
  [
    "child_process",
    `import { spawn } from "node:child_process";\nspawn("chromium", ["--remote-debugging-port=9222"]);\n`,
    "spawns chromium",
  ],
  [
    "a helper",
    `import { launch } from "./test/launch.ts";\nlaunch();\n`,
    "spawns --remote-debugging-pipe in scripts/test/launch.ts",
  ],
  [
    "Bun read as a value",
    `const { spawnSync } = Bun;\nspawnSync(["chromium", "--headless"]);\n`,
    "spawns chromium",
  ],
  [
    "bun imported as a whole",
    `import * as bun from "bun";\nbun.spawnSync(["chromium", "--headless"]);\n`,
    "spawns chromium",
  ],
  ["globalThis.Bun", `globalThis.Bun.spawn(["chromium", "--headless"]);\n`, "spawns chromium"],
  [
    "an alias of Bun.spawn",
    `const run = Bun.spawn;\nrun(["chromium", "--headless"]);\n`,
    "spawns chromium",
  ],
  [
    "an alias of globalThis.Bun.spawnSync",
    `const run = globalThis.Bun.spawnSync;\nrun(["chromium", "--headless"]);\n`,
    "spawns chromium",
  ],
  ["an alias of Bun.$", "const sh = Bun.$;\nsh`chromium --headless`;\n", "spawns chromium"],
  [
    "effect/process/ChildProcess",
    `import * as ChildProcess from "effect/process/ChildProcess";\nChildProcess.make("chromium", ["--headless"]);\n`,
    "spawns chromium",
  ],
  [
    "an effect/process/ChildProcess template with options",
    `import { make } from "effect/process/ChildProcess";\nmake({ cwd: "/" })\`chromium --headless\`;\n`,
    "spawns chromium",
  ],
  [
    "a local constant",
    `const chrome = "${chrome}";\nBun.spawnSync([chrome]);\n`,
    "spawns Google Chrome",
  ],
  [
    "a local constant that holds the arguments",
    `const flag = "--headless";\nconst args = ["/opt/app", flag];\nBun.spawn(args);\n`,
    "spawns --headless",
  ],
])(
  "fails a test that launches a browser through %s, registered as medium or not",
  (_, text, what) => {
    const check = tree({
      "scripts/cli.test.ts": text,
      "scripts/test/launch.ts": `export const launch = () => Bun.spawnSync(["/opt/app", "--remote-debugging-pipe"]);\n`,
    });
    const problem = `scripts/cli.test.ts starts a browser or Electron (${what}): rename it to scripts/cli.large.test.ts, which only a large command in .shipyard/tests.toml runs. See AGENTS.md "Tests".`;
    expect(check()).toEqual([problem]);
    expect(
      check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.test.ts"] } })),
    ).toEqual([problem]);
  },
);

it("counts a browser name only in the arguments of a spawning call", () => {
  const check = tree({
    "scripts/locate.test.ts": `const chrome = "${chrome}";\nexport const found = [chrome];\nBun.spawn(["sh", "-c", "true"], { cwd: "/" });\nexport const label = "the Chromium installer";\n`,
  });
  expect(check()).toEqual([unregistered("scripts/locate.test.ts", "uses Bun.spawn")]);
});

it("fails a spawning test that only the * component or another command selects", () => {
  const check = tree({ "scripts/cli.test.ts": spawning, "scripts/cli.ts": "" });
  expect(
    check({
      components: { cli: ["scripts/cli.ts"] },
      tests: {
        "*": ["test:all scripts/cli.test.ts"],
        cli: ["lint scripts/cli.test.ts"],
      },
    }),
  ).toEqual([unregistered("scripts/cli.test.ts", "uses Bun.spawnSync")]);
});

it("fails a declaration that names a missing or large test, selects one from two components, or has a glob that matches nothing", () => {
  const check = tree({
    "scripts/cli.test.ts": spawning,
    "apps/a/src/page.large.test.ts": plain,
  });
  expect(
    check({
      components: {
        cli: ["scripts/*.ts"],
        tool: ["tool/**"],
        app: {
          type: "and",
          rules: [
            { type: "glob", pattern: "apps/a/**" },
            { type: "not", rule: { type: "glob", pattern: "plugins/browser/**" } },
          ],
        },
      },
      tests: {
        "*": ["test:all"],
        cli: ["test:all scripts/cli.test.ts scripts/gone.test.ts"],
        tool: ["test:all scripts/cli.test.ts apps/a/src/page.large.test.ts"],
      },
    }),
  ).toEqual([
    ".shipyard/tests.toml: medium test scripts/gone.test.ts of component cli is not a test file in the repo",
    ".shipyard/tests.toml: apps/a/src/page.large.test.ts of component tool is large, so it cannot be medium too",
    ".shipyard/tests.toml: scripts/cli.test.ts is selected by 2 components (cli, tool); a medium test belongs to one",
    ".shipyard/tests.toml: glob tool/** of component tool matches no file",
    ".shipyard/tests.toml: glob plugins/browser/** of component app matches no file",
  ]);
});

it.each([
  ["uses setTimeout", `await new Promise((done) => setTimeout(done, 10));\n`],
  ["uses setInterval", `const timer = setInterval(() => {}, 10);\nclearInterval(timer);\n`],
  ["uses setTimeout", `globalThis.setTimeout(() => {}, 10);\n`],
  ["uses Bun.sleep", `await Bun.sleep(10);\n`],
  ["uses Bun.sleepSync", `Bun.sleepSync(10);\n`],
  ["imports sleep from bun", `import { sleep } from "bun";\nawait sleep(10);\n`],
  ["imports node:timers/promises", `import { setTimeout } from "node:timers/promises";\n`],
  ["imports timers", `import * as Timers from "timers";\nTimers.setImmediate(() => {});\n`],
  [
    "uses it.live from @effect/vitest",
    `import { it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nit.live("waits", () => Effect.sleep("10 millis"));\n`,
  ],
  [
    "imports live from @effect/vitest",
    `import { live } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nlive("waits", () => Effect.sleep("10 millis"));\n`,
  ],
  [
    "runs a layer with excludeTestServices",
    `import { layer } from "@effect/vitest";\nimport * as Layer from "effect/Layer";\nlayer(Layer.empty, { excludeTestServices: true })((it) => {});\n`,
  ],
  [
    "uses Effect.runPromise and Effect.sleep",
    `import { it } from "vitest";\nimport * as Effect from "effect/Effect";\nit("waits", () => Effect.runPromise(Effect.sleep("10 millis")));\n`,
  ],
  [
    "uses E.runFork and E.sleep",
    `import { it } from "@effect/vitest";\nimport * as E from "effect/Effect";\nit.effect("forks", () => E.sync(() => E.runFork(E.sleep("10 millis"))));\n`,
  ],
  [
    "uses runPromiseExit from effect/Effect and sleep from effect/Effect",
    `import { runPromiseExit, sleep } from "effect/Effect";\nawait runPromiseExit(sleep("10 millis"));\n`,
  ],
  [
    "uses Effect.runPromise and Effect.timeout",
    `import * as Effect from "effect/Effect";\nawait Effect.runPromise(Effect.timeout(Effect.never, "10 millis"));\n`,
  ],
  [
    "uses Effect.runPromise and Schedule.spaced",
    `import * as Effect from "effect/Effect";\nimport * as Schedule from "effect/Schedule";\nawait Effect.runPromise(Effect.retry(Effect.fail("busy"), Schedule.spaced("10 millis")));\n`,
  ],
  [
    "uses effect/ManagedRuntime and Effect.delay",
    `import * as Effect from "effect/Effect";\nimport * as Layer from "effect/Layer";\nimport * as ManagedRuntime from "effect/ManagedRuntime";\nawait ManagedRuntime.make(Layer.empty).runPromise(Effect.delay(Effect.void, "10 millis"));\n`,
  ],
])("fails a small test that %s", (what, text) => {
  const check = tree({ "packages/core/src/loop.test.ts": text });
  expect(check()).toEqual([realTime("packages/core/src/loop.test.ts", what)]);
});

it("fails a small test whose helper under a test/ dir sleeps", () => {
  const check = tree({
    "packages/core/test/wait.test.ts": `import { pause } from "./pause.ts";\nawait pause();\n`,
    "packages/core/test/pause.ts": `export const pause = () => Bun.sleep(10);\n`,
  });
  expect(check()).toEqual([
    realTime("packages/core/test/wait.test.ts", "uses Bun.sleep in packages/core/test/pause.ts"),
  ]);
});

it("fails a small test that runs an Effect whose helper under a test/ dir sleeps", () => {
  const check = tree({
    "packages/core/test/run.test.ts": `import * as Effect from "effect/Effect";\nimport { pause } from "./pause.ts";\nawait Effect.runPromise(pause);\n`,
    "packages/core/test/pause.ts": `import * as Effect from "effect/Effect";\nexport const pause = Effect.sleep("10 millis");\n`,
  });
  expect(check()).toEqual([
    realTime(
      "packages/core/test/run.test.ts",
      "uses Effect.runPromise and Effect.sleep in packages/core/test/pause.ts",
    ),
  ]);
});

it("passes TestClock sleeps, Effects run without waiting, real-time words in strings and comments, and medium tests that wait", () => {
  const check = tree({
    "packages/core/src/clock.test.ts": `import { it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\n// setTimeout(done, 10)\nit.effect("waits", () => Effect.sleep("10 millis"));\nexport const note = "Bun.sleep(10), Effect.runPromise and it.live are banned";\n`,
    "packages/core/src/sync.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\nit("adds", () => expect(Effect.runSync(Effect.succeed(1))).toBe(1));\n`,
    "packages/core/src/run.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\nimport * as Layer from "effect/Layer";\nimport * as ManagedRuntime from "effect/ManagedRuntime";\nimport * as Schedule from "effect/Schedule";\nconst runtime = ManagedRuntime.make(Layer.empty);\nit("answers", async () => {\n  expect(await Effect.runPromise(Effect.succeed(42))).toBe(42);\n  expect(await runtime.runPromise(Effect.retry(Effect.succeed(1), Schedule.recurs(2)))).toBe(1);\n});\n`,
    "scripts/cli.test.ts": `Bun.spawnSync(["true"]);\nawait Bun.sleep(10);\n`,
    "scripts/cli.ts": "",
  });
  expect(
    check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.ts"] } })),
  ).toEqual([]);
});

it("pairs a runner only with a wait outside the it.effect bodies, which run on TestClock", () => {
  const check = tree({
    "packages/core/src/mixed.test.ts": `import { expect, it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nit.effect("waits", () => Effect.sleep("10 millis"));\nit("answers", async () => {\n  expect(await Effect.runPromise(Effect.succeed(1))).toBe(1);\n});\n`,
    "packages/core/src/block.test.ts": `import { layer } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nimport * as Layer from "effect/Layer";\nlayer(Layer.empty)("block", (it) => {\n  it.effect.each(["1 millis", "2 millis"])("waits %s", (time) => Effect.sleep(time));\n});\nexport const answer = Effect.runPromise(Effect.succeed(1));\n`,
    "packages/core/src/alias.test.ts": `import * as Vitest from "@effect/vitest";\nimport { effect as test } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nVitest.it.effect("delays", () => Effect.delay(Effect.void, "10 millis"));\ntest.skip("times out", () => Effect.timeout(Effect.never, "10 millis"));\nexport const answer = Effect.runPromise(Effect.succeed(1));\n`,
    "packages/core/src/shared.test.ts": `import { it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nconst pause = Effect.sleep("10 millis");\nit.effect("waits", () => pause);\nit("runs", () => Effect.runPromise(pause));\n`,
  });
  expect(check()).toEqual([
    realTime("packages/core/src/shared.test.ts", "uses Effect.runPromise and Effect.sleep"),
  ]);
});

const writeDeclaration = (text: string) => {
  const root = mkdtempSync(join(tmpdir(), "check-test-tiers-"));
  roots.push(root);
  mkdirSync(join(root, ".shipyard"));
  writeFileSync(join(root, ".shipyard", "tests.toml"), text);
  return root;
};

it("reads the keys of .shipyard/tests.toml it checks and leaves the rest to shipyard", () => {
  const root = writeDeclaration(`version = 1
[[setup]]
run = ["bun", "--version"]
key = true
[commands]
"test:all" = ["bun", "run", "test:all"]
[components]
cli = ["cli.ts"]
app = { type = "not", rule = { type = "glob", pattern = "cli.ts" } }
[tests]
"*" = ["test:all"]
cli = ["test:all cli.test.ts"]
[groups]
pr = { type = "touched" }
merge = { type = "group", name = "pr" }
ci = { type = "whole" }
`);
  expect(readDeclaration(root)).toEqual({
    components: {
      cli: ["cli.ts"],
      app: { type: "not", rule: { type: "glob", pattern: "cli.ts" } },
    },
    tests: { "*": ["test:all"], cli: ["test:all cli.test.ts"] },
  });
});

it.each([
  [
    "a component that is not a glob list or rule",
    `[components]\ncli = "cli.ts"\n`,
    '["components"]["cli"]',
  ],
  [
    "a [tests] entry that is not a list",
    `[tests]\ncli = "test:all cli.test.ts"\n`,
    '["tests"]["cli"]',
  ],
])("rejects a .shipyard/tests.toml with %s", (_, text, at) => {
  expect(() => readDeclaration(writeDeclaration(text))).toThrow(`at ${at}`);
});
