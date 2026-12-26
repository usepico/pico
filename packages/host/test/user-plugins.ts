// Writes plugins into a home's user/plugins/.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { fixture, reportOf, writeFile } from "./host.ts";

export const link = (target: string, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.symlink(target, path);
  }).pipe(Effect.provide(BunFileSystem.layer));

// A plugin module: vitest's Bun finds no effect from a temporary directory, so it takes a fixture's
// definition by its path. Importing it leaves a file named imported beside it.
const quiet = `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
await Bun.write(new URL("./imported", import.meta.url), "");
`;

// The same definition under another plugin name.
export const named = (name: string) =>
  `${quiet}export default { ...quiet, api: { ...quiet.api, name: "${name}" } };\n`;

export const manifest = (name: string, exports: unknown = { ".": "./index.ts" }) =>
  JSON.stringify({ name, exports });

// Writes a folder of a plugin named after it, @me/<folder> with the plugin name me/<folder>, unless files says otherwise.
export const plugin = (
  home: string,
  folder: string,
  files: Readonly<Record<string, string>> = {},
) => {
  const all = {
    "package.json": manifest(`@me/${folder}`),
    "index.ts": named(`me/${folder}`),
    ...files,
  };
  return Effect.forEach(Object.entries(all), ([path, text]) =>
    writeFile(`${home}/user/plugins/${folder}/${path}`, text),
  );
};

// Each row's package with its status, in the report's order.
export const rowsOf = (
  home: string,
  ...rest: [own?: Readonly<Record<string, string>>, tsc?: string]
) =>
  Effect.map(reportOf(home, [], ...rest), (report) =>
    report.plugins.map((row) => [row.package, row.status] as const),
  );
