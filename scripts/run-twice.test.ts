import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const actionPath = join(repo, ".github/actions/run-twice");
const action = Bun.YAML.parse(readFileSync(join(actionPath, "action.yml"), "utf8")) as {
  runs: { steps: ReadonlyArray<{ run: string }> };
};
const actionScript = action.runs.steps[0]?.run ?? "";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Each project links a node_modules of its own, so its Vitest runs write their caches there and not
// into the repo's.
const project = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), "run-twice-"));
  roots.push(root);
  const modules = join(root, "node_modules");
  mkdirSync(modules);
  for (const name of readdirSync(join(repo, "node_modules")))
    if (name !== ".vite" && name !== ".vitest-cache")
      symlinkSync(join(repo, "node_modules", name), join(modules, name));
  const vitest = "bun --bun run vitest run --no-fsModuleCache";
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      type: "module",
      scripts: {
        "test:all": vitest,
        "test:large": `${vitest} --config vitest.large.config.ts`,
      },
    }),
  );
  writeFileSync(
    join(root, "vitest.config.ts"),
    `import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["**/*.test.ts"], exclude: ["node_modules/**", "**/*.large.test.ts"] } });
`,
  );
  writeFileSync(
    join(root, "vitest.large.config.ts"),
    `import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["**/*.large.test.ts"], exclude: ["node_modules/**"] } });
`,
  );
  for (const [name, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), source);
  }
  return root;
};

const passes = `import { it } from "vitest";\nit("passes", () => {});\n`;
// Fails until the marker file exists, which the first failure writes.
const failsOnce = (
  marker: string,
  body = `throw new Error("first attempt")`,
) => `import { existsSync, writeFileSync } from "node:fs";
import { it } from "vitest";
it("fails once", async () => {
  if (existsSync("${marker}")) return;
  writeFileSync("${marker}", "");
  ${body}
});
`;
const alwaysFails = `import { expect, it } from "vitest";\nit("fails", () => expect(1).toBe(2));\n`;

interface Outcome {
  readonly status: number | null;
  readonly first: string;
  readonly second: string;
  readonly output: string;
}

const runAction = (root: string, commands: string, actions = false): Outcome => {
  const result = spawnSync("bash", ["-c", `exec 2>&1; ${actionScript}`], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      COMMANDS: commands,
      GITHUB_ACTION_PATH: actionPath,
      GITHUB_ACTIONS: actions ? "true" : "false",
      NO_COLOR: "1",
      FORCE_COLOR: "0",
    },
  });
  const output = result.stdout;
  const [first = "", ...rest] = output.split("Failed once, running again");
  return { status: result.status, first, second: rest.join("Failed once, running again"), output };
};

const testFiles = (output: string): readonly string[] =>
  [
    ...new Set([...output.matchAll(/(?:✓|✗|×|❯|FAIL)\s+(\S+\.test\.ts)/gu)].map((m) => m[1] ?? "")),
  ].toSorted();

it("reruns only the failed file, and passes with a warning when it passes the second time", () => {
  const root = project({
    "a.test.ts": passes,
    "b.test.ts": passes,
    "c.test.ts": failsOnce("c.ran"),
  });
  const { status, first, second, output } = runAction(root, "bun run test:all");
  expect(testFiles(first)).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
  expect(testFiles(second)).toEqual(["c.test.ts"]);
  expect(output).toContain("::warning title=Passed on the second attempt::bun run test:all");
  expect(status).toBe(0);
}, 120_000);

it("reruns only the failed file, and fails with an error when it fails the second time", () => {
  const root = project({ "a.test.ts": passes, "b.test.ts": passes, "c.test.ts": alwaysFails });
  const { status, second, output } = runAction(root, "bun run test:all");
  expect(testFiles(second)).toEqual(["c.test.ts"]);
  expect(output).toContain("::error title=Failed twice::bun run test:all");
  expect(status).toBe(1);
}, 120_000);

it("reruns every file when an unhandled error fails a run in which every file passed", () => {
  const root = project({
    "a.test.ts": failsOnce(
      "a.ran",
      `setTimeout(() => { throw new Error("unhandled"); }, 0); await new Promise((r) => setTimeout(r, 50));`,
    ),
    "b.test.ts": passes,
  });
  const { status, first, second } = runAction(root, "bun run test:all");
  expect(first).toContain("Unhandled Error");
  expect(testFiles(second)).toEqual(["a.test.ts", "b.test.ts"]);
  expect(status).toBe(0);
}, 120_000);

it("reruns every file when a file fails and an unhandled error comes from a passing file", () => {
  const root = project({
    "a.test.ts": failsOnce(
      "a.ran",
      `setTimeout(() => { throw new Error("unhandled"); }, 0); await new Promise((r) => setTimeout(r, 50));`,
    ),
    "b.test.ts": failsOnce("b.ran"),
    "c.test.ts": passes,
  });
  const { status, second } = runAction(root, "bun run test:all");
  expect(testFiles(second)).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
  expect(status).toBe(0);
}, 120_000);

it("reruns every file when Vitest crashes before it writes a result", () => {
  const root = project({ "a.test.ts": passes, "b.test.ts": passes });
  writeFileSync(
    join(root, "vitest.config.ts"),
    `import { existsSync, writeFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
if (!existsSync("crashed")) { writeFileSync("crashed", ""); throw new Error("config crash"); }
export default defineConfig({ test: { include: ["**/*.test.ts"], exclude: ["node_modules/**"] } });
`,
  );
  const { status, second, output } = runAction(root, "bun run test:all");
  expect(testFiles(second)).toEqual(["a.test.ts", "b.test.ts"]);
  expect(output).toContain("::warning title=Passed on the second attempt::bun run test:all");
  expect(status).toBe(0);
}, 120_000);

it("takes the second attempt of each command from that command's own first attempt", () => {
  const root = project({
    "a.test.ts": passes,
    "c.test.ts": failsOnce("c.ran"),
    "d.large.test.ts": passes,
    "e.large.test.ts": passes,
  });
  writeFileSync(
    join(root, "vitest.large.config.ts"),
    `import { existsSync, writeFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
if (!existsSync("crashed")) { writeFileSync("crashed", ""); throw new Error("config crash"); }
export default defineConfig({ test: { include: ["**/*.large.test.ts"], exclude: ["node_modules/**"] } });
`,
  );
  const { status, output } = runAction(root, "bun run test:all\nbun run test:large");
  const [all = "", large = ""] = output.split(
    "::warning title=Passed on the second attempt::bun run test:all",
  );
  const [, allSecond = ""] = all.split("Failed once, running again");
  expect(testFiles(allSecond)).toEqual(["c.test.ts"]);
  expect(large).toContain("::warning title=Passed on the second attempt::bun run test:large");
  expect(testFiles(large)).toEqual(["d.large.test.ts", "e.large.test.ts"]);
  expect(status).toBe(0);
}, 180_000);

it("counts a file that fails while it loads as failed and reruns it", () => {
  const root = project({
    "a.test.ts": passes,
    "c.test.ts": `import "./helper.ts";\nimport { it } from "vitest";\nit("passes", () => {});\n`,
    "helper.ts": `import { existsSync, writeFileSync } from "node:fs";
if (!existsSync("helper.ran")) { writeFileSync("helper.ran", ""); throw new Error("import error"); }
`,
  });
  const { status, second, output } = runAction(root, "bun run test:all");
  expect(testFiles(second)).toEqual(["c.test.ts"]);
  expect(output).toContain("::warning title=Passed on the second attempt::bun run test:all");
  expect(status).toBe(0);
}, 120_000);

it("runs a line that is no Vitest command again in full, and still runs the lines after a failing one", () => {
  const root = project({});
  const { status, output } = runAction(
    root,
    [
      `if [ -f lint.ran ]; then echo second; else touch lint.ran; echo first; exit 1; fi`,
      `echo later`,
      `echo bun run lint`,
    ].join("\n"),
  );
  expect(output).toMatch(/first\n(?:.*\n)*second\n/u);
  expect(output).toContain("::warning title=Passed on the second attempt::if [ -f lint.ran ]");
  expect(output).toContain("later");
  expect(status).toBe(0);
});

it("does not rerun a file whose path ends with the path of the failed file", () => {
  const root = project({
    "pkg/a/stop.test.ts": failsOnce("a.ran"),
    "pkg/b/stop.test.ts": passes,
    "pkg/stop.test.ts": passes,
  });
  const { status, first, second } = runAction(root, "bun run test:all");
  expect(first).toContain("pkg/b/stop.test.ts");
  expect(second).toContain("pkg/a/stop.test.ts");
  expect(second).not.toContain("pkg/b/stop.test.ts");
  expect(second).not.toMatch(/pkg\/stop\.test\.ts/u);
  expect(status).toBe(0);
}, 120_000);

it("keeps the github-actions reporter's annotations on the first attempt, and leaves them out of a run off Actions", () => {
  const files = { "a.test.ts": passes, "c.test.ts": failsOnce("c.ran") };
  const onActions = runAction(project(files), "bun run test:all", true).first;
  expect(testFiles(onActions)).toEqual(["a.test.ts", "c.test.ts"]);
  expect(onActions).toContain("::error");
  expect(runAction(project(files), "bun run test:all", false).first).not.toContain("::error file=");
}, 180_000);

it("reruns every file when a test worker dies, which leaves a file unfinished", () => {
  const root = project({
    "a.test.ts": passes,
    "b.test.ts": failsOnce("b.ran", `process.kill(process.pid, "SIGKILL")`),
    "c.test.ts": failsOnce("c.ran"),
  });
  const { status, first, second } = runAction(root, "bun run test:all");
  expect(first).toContain("c.test.ts");
  expect(testFiles(second)).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
  expect(status).toBe(0);
}, 120_000);

it("reruns every file when bail interrupts a run before some files ran", () => {
  const root = project({
    "a.test.ts": failsOnce("a.ran"),
    "b.test.ts": passes,
    "c.test.ts": passes,
  });
  writeFileSync(
    join(root, "vitest.config.ts"),
    `import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["**/*.test.ts"], exclude: ["node_modules/**"], bail: 1, fileParallelism: false } });
`,
  );
  const { status, second } = runAction(root, "bun run test:all");
  expect(testFiles(second)).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
  expect(status).toBe(0);
}, 120_000);

it("runs a compound line in full, and never narrows it as if it were a Vitest command", () => {
  const root = project({ "a.test.ts": passes });
  const { status, output } = runAction(root, "bun run test:all && false");
  expect(output).toContain("::error title=Failed twice::bun run test:all && false");
  expect(status).toBe(1);
}, 120_000);

const eight = ["a", "b", "c", "d", "e", "f", "g", "h"];

it("reruns the failed files of a shard without the shard flag, so none of them is split away again", () => {
  const root = project(
    Object.fromEntries(eight.map((name) => [`${name}.test.ts`, failsOnce(`${name}.ran`)])),
  );
  const { status, first, second, output } = runAction(root, "bun run test:all --shard=1/2");
  const ran = testFiles(first);
  expect(ran.length).toBeGreaterThanOrEqual(2);
  expect(ran.length).toBeLessThan(eight.length);
  expect(testFiles(second)).toEqual(ran);
  expect(output).toContain(
    "::warning title=Passed on the second attempt::bun run test:all --shard=1/2",
  );
  expect(status).toBe(0);
}, 180_000);

it("repeats the shard and no other file when a run leaves no failed file to name", () => {
  const unhandled = (name: string) =>
    failsOnce(
      `${name}.ran`,
      `setTimeout(() => { throw new Error("unhandled"); }, 0); await new Promise((r) => setTimeout(r, 50));`,
    );
  const root = project(
    Object.fromEntries(eight.map((name) => [`${name}.test.ts`, unhandled(name)])),
  );
  const { status, first, second } = runAction(root, "bun run test:all --shard=2/2");
  const ran = testFiles(first);
  expect(ran.length).toBeGreaterThanOrEqual(2);
  expect(ran.length).toBeLessThan(eight.length);
  expect(testFiles(second)).toEqual(ran);
  expect(status).toBe(0);
}, 180_000);
