import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestTiers } from "../check-test-tiers.ts";
import { type Declaration } from "./test-declaration.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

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

const realTime = (test: string, what: string) =>
  `${test} is a small test that runs on the real clock (${what}): run it under TestClock with it.effect from @effect/vitest.`;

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
  const check = tree({ "packages/kernel/src/loop.test.ts": text });
  expect(check()).toEqual([realTime("packages/kernel/src/loop.test.ts", what)]);
});

it("fails a small test whose helper under a test/ dir sleeps", () => {
  const check = tree({
    "packages/kernel/test/wait.test.ts": `import { pause } from "./pause.ts";\nawait pause();\n`,
    "packages/kernel/test/pause.ts": `export const pause = () => Bun.sleep(10);\n`,
  });
  expect(check()).toEqual([
    realTime(
      "packages/kernel/test/wait.test.ts",
      "uses Bun.sleep in packages/kernel/test/pause.ts",
    ),
  ]);
});

it("fails a small test that runs an Effect whose helper under a test/ dir sleeps", () => {
  const check = tree({
    "packages/kernel/test/run.test.ts": `import * as Effect from "effect/Effect";\nimport { pause } from "./pause.ts";\nawait Effect.runPromise(pause);\n`,
    "packages/kernel/test/pause.ts": `import * as Effect from "effect/Effect";\nexport const pause = Effect.sleep("10 millis");\n`,
  });
  expect(check()).toEqual([
    realTime(
      "packages/kernel/test/run.test.ts",
      "uses Effect.runPromise and Effect.sleep in packages/kernel/test/pause.ts",
    ),
  ]);
});

it("passes TestClock sleeps, Effects run without waiting, real-time words in strings, comments and type names, and medium tests that wait", () => {
  const check = tree({
    "packages/kernel/src/clock.test.ts": `import { it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\n// setTimeout(done, 10)\nit.effect("waits", () => Effect.sleep("10 millis"));\nexport const note = "Bun.sleep(10), Effect.runPromise and it.live are banned";\n`,
    "packages/kernel/src/sync.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\nit("adds", () => expect(Effect.runSync(Effect.succeed(1))).toBe(1));\n`,
    "packages/kernel/src/run.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\nimport * as Layer from "effect/Layer";\nimport * as ManagedRuntime from "effect/ManagedRuntime";\nimport * as Schedule from "effect/Schedule";\nconst runtime = ManagedRuntime.make(Layer.empty);\nit("answers", async () => {\n  expect(await Effect.runPromise(Effect.succeed(42))).toBe(42);\n  expect(await runtime.runPromise(Effect.retry(Effect.succeed(1), Schedule.recurs(2)))).toBe(1);\n});\n`,
    "packages/kernel/src/types.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\nimport { sleep } from "effect/Effect";\ntype Times = { [sleep in "morning" | "evening"]: number };\ntype Box<sleep> = { readonly value: number };\nit("answers", async () => expect(await Effect.runPromise(Effect.succeed(1))).toBe(1));\n`,
    "packages/kernel/src/heritage.test.ts": `import { expect, it } from "vitest";\nimport * as Effect from "effect/Effect";\ninterface Paused extends Effect.sleep {}\nclass Pause implements Effect.sleep {}\nit("answers", async () => expect(await Effect.runPromise(Effect.succeed(1))).toBe(1));\n`,
    "scripts/cli.test.ts": `Bun.spawnSync(["true"]);\nawait Bun.sleep(10);\n`,
    "scripts/cli.ts": "",
  });
  expect(
    check(medium({ cli: { tests: ["scripts/cli.test.ts"], globs: ["scripts/cli.ts"] } })),
  ).toEqual([]);
});

it("pairs a runner only with a wait outside the it.effect bodies, which run on TestClock", () => {
  const check = tree({
    "packages/kernel/src/mixed.test.ts": `import { expect, it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nit.effect("waits", () => Effect.sleep("10 millis"));\nit("answers", async () => {\n  expect(await Effect.runPromise(Effect.succeed(1))).toBe(1);\n});\n`,
    "packages/kernel/src/block.test.ts": `import { layer } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nimport * as Layer from "effect/Layer";\nlayer(Layer.empty)("block", (it) => {\n  it.effect.each(["1 millis", "2 millis"])("waits %s", (time) => Effect.sleep(time));\n});\nexport const answer = Effect.runPromise(Effect.succeed(1));\n`,
    "packages/kernel/src/alias.test.ts": `import * as Vitest from "@effect/vitest";\nimport { effect as test } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nVitest.it.effect("delays", () => Effect.delay(Effect.void, "10 millis"));\ntest.skip("times out", () => Effect.timeout(Effect.never, "10 millis"));\nexport const answer = Effect.runPromise(Effect.succeed(1));\n`,
    "packages/kernel/src/shared.test.ts": `import { it } from "@effect/vitest";\nimport * as Effect from "effect/Effect";\nconst pause = Effect.sleep("10 millis");\nit.effect("waits", () => pause);\nit("runs", () => Effect.runPromise(pause));\n`,
  });
  expect(check()).toEqual([
    realTime("packages/kernel/src/shared.test.ts", "uses Effect.runPromise and Effect.sleep"),
  ]);
});
