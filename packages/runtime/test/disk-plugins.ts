// Builds the plugin fixtures of packages/host/test/fixtures into a home with scripts/build-plugin.ts,
// the one writer of the format the host loads, and writes the home's state/plugins.json.
import * as Effect from "effect/Effect";
import { finished, writeFile } from "./runtime-process.ts";

const fixtures = `${import.meta.dirname}/../../host/test/fixtures`;
const buildPlugin = `${import.meta.dirname}/../../../scripts/build-plugin.ts`;

export const builtInto = (root: string, out: string, fixture: string) =>
  Effect.flatMap(
    finished({
      runtime: [process.execPath, buildPlugin],
      args: [`${fixtures}/${fixture}`, "--out", out],
      root,
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
    }),
    (build) =>
      build.code === 0
        ? Effect.succeed(build.stdout.trim())
        : Effect.die(`building ${fixture} exited ${build.code}: ${build.stderr}`),
  );

const pluginsJson = (versions: Readonly<Record<string, string>>) =>
  `${JSON.stringify(versions, null, 2)}\n`;

// Each package mapped to the fixture it is built from; answers each package's version directory.
export const installed = (root: string, home: string, plugins: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const versions = Object.fromEntries(
      yield* Effect.forEach(
        Object.entries(plugins),
        ([pkg, fixture]) =>
          Effect.map(
            builtInto(root, `${home}/plugins/${pkg}`, fixture),
            (version) => [pkg, version] as const,
          ),
        { concurrency: "unbounded" },
      ),
    );
    yield* writeFile(`${home}/state/plugins.json`, pluginsJson(versions));
    return versions;
  });
