import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkTestTiers } from "./check-test-tiers.ts";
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

const unregistered = (test: string, what: string) =>
  `${test} spawns a process (${what}): add it to a [tests] entry of the test:all command in .shipyard/tests.toml, under a component whose globs are the code it spawns. See AGENTS.md "Tests".`;

const browserPlugin = {
  "plugins/browser/package.json": `{ "name": "@pico/plugin-browser", "exports": { ".": "./src/index.ts", "./api": "./src/api.ts" } }\n`,
  "plugins/browser/src/index.ts": "export {};\n",
  "plugins/browser/src/api.ts": "export {};\n",
};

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
  const check = tree({ ...browserPlugin, "plugins/a/src/page.test.ts": text });
  expect(check()).toEqual([
    expect.stringMatching(
      /^plugins\/a\/src\/page\.test\.ts starts a browser or Electron \(imports /u,
    ),
  ]);
  expect(check()[0]).toContain(
    "rename it to plugins/a/src/page.large.test.ts, which only a large command in .shipyard/tests.toml runs",
  );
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

it("ignores the tier check's marker names written as keys, member names or bindings", () => {
  const check = tree({
    "scripts/keys.test.ts": [
      `const counts = { __tiers_spawn__: 5, __tiers_bun__: 1, __tiers_setTimeout__: 2 };`,
      `export const n = counts.__tiers_spawnSync__;`,
      `export class Box { __tiers_shell__ = 1; }`,
      `export const wait = (__tiers_sleep__: number) => __tiers_sleep__ + n;`,
    ].join("\n"),
  });
  expect(check()).toEqual([]);
});

it("ignores names that contain a marker name, and sees a real spawn beside a binding named like one", () => {
  const check = tree({
    "scripts/longer.test.ts": [
      `const counts = { __tiers_spawn__count: 5 };`,
      `const __tiers_bun__count = 1;`,
      `export const n = counts.__tiers_spawn__count + __tiers_bun__count;`,
      `export const __tiers_sleep__total = n;`,
    ].join("\n"),
    "scripts/beside.test.ts": [
      `const wrap = (__tiers_spawnSync__: number) => __tiers_spawnSync__ + 1;`,
      `wrap(1);`,
      `Bun.spawnSync(["true"]);`,
    ].join("\n"),
  });
  expect(check()).toEqual([unregistered("scripts/beside.test.ts", "uses Bun.spawnSync")]);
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
  ["a plain firefox command", `Bun.spawn(["firefox"]);\n`, "spawns firefox"],
  [
    "Safari opened by name",
    `import { spawn } from "node:child_process";\nspawn("open", ["-a", "Safari"]);\n`,
    "spawns Safari",
  ],
  [
    "a distribution's browser command",
    `Bun.spawn(["chromium-browser", "--no-sandbox"]);\n`,
    "spawns chromium",
  ],
  [
    "Playwright's chromium cache",
    `Bun.spawn(["/home/dev/.cache/ms-playwright/chromium-1091/chrome-linux/chrome"]);\n`,
    "spawns chromium",
  ],
  [
    "Playwright's headless shell cache",
    `Bun.spawn(["/home/dev/.cache/ms-playwright/chromium_headless_shell-1155/chrome-linux/headless_shell"]);\n`,
    "spawns chromium",
  ],
  ["a Windows chromium.exe", `Bun.spawn(["C:\\\\bin\\\\chromium.exe"]);\n`, "spawns chromium"],
  [
    "a browser in its app bundle",
    `Bun.spawn(["/Applications/Firefox.app/Contents/MacOS/firefox"]);\n`,
    "spawns Firefox",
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
