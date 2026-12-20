import * as Effect from "effect/Effect";
import { homeWith } from "./lifecycle-process.ts";
import { writeFile } from "./runtime-process.ts";

const main = `${import.meta.dirname}/../src/main.ts`;

// What the fake checkout's plugins script does: write `plugins` as the home's state/plugins.json, or
// fail with `pluginsFail` on stderr. What its build script does: build a pico-runtime that answers `version` with
// `version`, or with the checkout's name from the real build script when `named`, or fails it
// without either, fail with `fail` on stderr, build one whose daemon exits 1, build one that writes
// its pid to `silent` and never answers `version`, or write part of its output, record its pid and
// PICO_BUILD_PARENT in `hang` and wait for a file named `hang` plus `.done` before it finishes.
export interface FakeBuild {
  readonly plugins?: Readonly<Record<string, string>>;
  readonly pluginsFail?: string;
  readonly version?: string;
  readonly named?: true;
  readonly fail?: string;
  readonly daemon?: "crashes";
  readonly silent?: string;
  readonly hang?: string;
}

// The build script imports a package that only `bun install` puts in node_modules, by its path, since
// bun would install a missing package by name itself.
const buildScript = `import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { runtimeScript } from "../node_modules/fake-runtime/index.js";
import { runtimeVersion } from ${JSON.stringify(`${import.meta.dirname}/../../../scripts/build-runtime.ts`)};

const { values } = parseArgs({ options: { outfile: { type: "string" } } });
const outfile = values.outfile;
const build = JSON.parse(readFileSync(\`\${import.meta.dirname}/../build.json\`, "utf8"));
if (build.named) build.version = runtimeVersion(\`\${import.meta.dirname}/..\`);
if (build.fail !== undefined) {
  console.error(build.fail);
  process.exit(1);
}
if (build.hang !== undefined) {
  writeFileSync(outfile, "#!/bin/sh\\n");
  writeFileSync(build.hang, \`\${process.pid} \${process.env.PICO_BUILD_PARENT}\`);
  while (!existsSync(\`\${build.hang}.done\`)) await Bun.sleep(20);
  writeFileSync(outfile, runtimeScript(build));
} else {
  writeFileSync(outfile, runtimeScript(build));
  chmodSync(outfile, 0o755);
}
`;

const pluginsScript = `import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { home: { type: "string" } } });
const build = JSON.parse(readFileSync(\`\${import.meta.dirname}/../build.json\`, "utf8"));
if (build.pluginsFail !== undefined) {
  console.error(build.pluginsFail);
  process.exit(1);
}
if (build.plugins !== undefined) {
  mkdirSync(\`\${values.home}/state\`, { recursive: true });
  writeFileSync(\`\${values.home}/state/plugins.json\`, JSON.stringify(build.plugins));
}
`;

const runtimeModule = `export const runtimeScript = (build) => [
  "#!/bin/sh",
  build.silent !== undefined
    ? \`for arg; do [ "$arg" = version ] && echo $$ > "\${build.silent}" && exec sleep 90; done\`
    : build.version === undefined
    ? 'for arg; do [ "$arg" = version ] && echo "no version in this build" >&2 && exit 1; done'
    : \`for arg; do [ "$arg" = version ] && echo \${build.version} && exit 0; done\`,
  ...(build.daemon === "crashes" ? ['for arg; do [ "$arg" = daemon ] && exit 1; done'] : []),
  \`exec "${process.execPath}" "${main}" "$@"\`,
  "",
].join("\\n");
`;

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args],
    { cwd, stderr: "pipe" },
  );
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
};

const packageJson = JSON.stringify({
  name: "pico",
  private: true,
  dependencies: { "fake-runtime": "file:./fake-runtime" },
});

const runtimePackageJson = JSON.stringify({
  name: "fake-runtime",
  version: "1.0.0",
  module: "index.js",
});

export const fakeCheckout = (root: string) =>
  Effect.gen(function* () {
    const checkout = `${root}/checkout`;
    yield* writeFile(`${checkout}/package.json`, packageJson);
    yield* writeFile(`${checkout}/fake-runtime/package.json`, runtimePackageJson);
    yield* writeFile(`${checkout}/fake-runtime/index.js`, runtimeModule);
    yield* writeFile(`${checkout}/scripts/build-runtime.ts`, buildScript);
    yield* writeFile(`${checkout}/scripts/install-plugins.ts`, pluginsScript);
    yield* writeFile(`${checkout}/.gitignore`, "node_modules/\nbuild.json\n");
    const install = Bun.spawnSync(["bun", "install"], { cwd: checkout, stderr: "pipe" });
    if (install.exitCode !== 0) throw new Error(`bun install: ${install.stderr.toString()}`);
    Bun.spawnSync(["rm", "-rf", `${checkout}/node_modules`]);
    git(checkout, "init", "--quiet");
    git(checkout, "add", ".");
    git(checkout, "commit", "--quiet", "-m", "fake pico");
    return checkout;
  });

// A package.json whose dependencies no longer match the checkout's bun.lock.
export const withoutDependencies = (checkout: string) =>
  writeFile(`${checkout}/package.json`, JSON.stringify({ name: "pico", private: true }));

export const willBuild = (checkout: string, build: FakeBuild) =>
  writeFile(`${checkout}/build.json`, JSON.stringify(build));

// A home beside a fake checkout, and the update of the home from that checkout.
export const updating = (build: Parameters<typeof homeWith>[0]) =>
  Effect.gen(function* () {
    const home = yield* homeWith(build);
    const checkout = yield* fakeCheckout(home.root);
    return { ...home, checkout, update: home.run(["update", "--checkout", checkout]) };
  });
