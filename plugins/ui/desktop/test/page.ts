// The window's page built from this checkout the way pico builds it, and put in a home for a pico that runs
// in the test's process.
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { daemonPlugin } from "@usepico/daemon/plugin";
import { buildPage, openPage } from "@usepico/page-build";
import type { Started } from "@usepico/page-build/page";
import { type Beside, writeFile } from "@usepico/ui-page/testing";

const root = Bun.fileURLToPath(new URL("../../../../", import.meta.url));
const shell = "plugins/ui/desktop/src/shell.ts";

export interface BuiltPage {
  readonly id: string;
  readonly dir: string;
}

// A shell like the window's own whose page is test/layout-page.ts.
const hookedShell = `import shell from "${root}${shell}";
export default { ...shell, page: "${import.meta.dirname}/layout-page.ts" };
`;

// The page with the ./ui of each package in packages, by its directory.
export const builtPage = (options: {
  readonly hooked: boolean;
  readonly plugins: Readonly<Record<string, string>>;
}) =>
  Effect.gen(function* () {
    const [release, home] = [yield* tempDir, yield* tempDir];
    yield* writeFile(`${release}/bunfig.toml`, "");
    yield* writeFile(`${release}/tsconfig.json`, `{ "extends": "${root}tsconfig.json" }`);
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${release}/plugins/ui/desktop/src`, { recursive: true });
    yield* fs.makeDirectory(`${release}/plugins/ui/mobile/src`, { recursive: true });
    yield* writeFile(
      `${release}/plugins/ui/mobile/src/shell.ts`,
      `export { default } from "${root}plugins/ui/mobile/src/shell.ts";\n`,
    );
    yield* writeFile(
      `${release}/${shell}`,
      options.hooked ? hookedShell : `export { default } from "${root}${shell}";\n`,
    );
    const { id } = yield* buildPage({
      home,
      release,
      version: "test",
      plugins: Object.entries(options.plugins).map(([name, dir]) => ({
        package: name,
        from: "pico",
        dir,
        ui: `${dir}/src/ui.ts`,
      })),
    });
    return { id, dir: `${home}/page/${id}` } satisfies BuiltPage;
  }).pipe(Effect.provide(BunServices.layer), Effect.orDie);

// The page pico builds without any plugin.
export class BarePage extends Context.Service<BarePage, BuiltPage>()("test/BarePage") {
  static readonly layer = Layer.effect(BarePage, builtPage({ hooked: false, plugins: {} }));
}

// Makes page the one the home's windows open, as a start that became ready with plugins does.
export const putPage = (home: string, page: BuiltPage, plugins: Started["plugins"]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${home}/page`, { recursive: true });
    const at = `${home}/page/${page.id}`;
    if (!(yield* fs.exists(at))) yield* fs.symlink(page.dir, at);
    const started: Started = { page: page.id, plugins, restricted: null };
    yield* openPage(home, started);
    return started;
  }).pipe(Effect.provide(BunServices.layer), Effect.orDie);

// pico/daemon of a start that answers started.
export const daemonOf = (started: Effect.Effect<Started>): Beside => ({
  name: "@usepico/daemon",
  definition: daemonPlugin("/nowhere", Effect.never, started, Effect.never, Effect.void),
});

export const rowsOf = (plugins: ReadonlyArray<Beside>): Started["plugins"] =>
  plugins.map(({ name, definition }) => ({
    package: name,
    name: definition.api.name,
    status: { _tag: "On" },
  }));
