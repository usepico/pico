// Boots Host.layer on a temporary home with test plugins.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Host from "@usepico/host";
import { Plugin } from "@usepico/kernel-api";

export const tempHome = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped(),
).pipe(Effect.provide(BunFileSystem.layer));

export const tomlFile = (home: string) => `${home}/user/pico.toml`;

export const writeFile = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const writeToml = (home: string, text: string) => writeFile(tomlFile(home), text);

export const readFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => info.mode & 0o777),
    Effect.provide(BunFileSystem.layer),
  );

export const makeDirWithMode = (path: string, mode: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
    yield* fs.chmod(path, mode);
  }).pipe(Effect.provide(BunFileSystem.layer));

const CountedApi = Plugin.api("test/counted", {});

// A plugin that counts its setups and keeps the settings the last one received.
export const counted = (
  options: {
    readonly defaultEnabled?: boolean;
    readonly settings?: Schema.Codec<unknown, unknown>;
  } = {},
) => {
  let setups = 0;
  let received: unknown;
  const definition = Plugin.define(CountedApi, {
    ...options,
    setup: (settings) =>
      Effect.sync(() => {
        setups++;
        received = settings;
      }),
  });
  return {
    plugin: { package: "@usepico/test-counted", definition },
    setups: () => setups,
    received: () => received,
  };
};

const plainDefinition = Plugin.define(Plugin.api("test/plain", {}), { setup: () => Effect.void });
export const plain = { package: "@usepico/test-plain", definition: plainDefinition };

const requirerDefinition = Plugin.define(Plugin.api("test/requirer", {}), {
  requires: [CountedApi],
  setup: () => Effect.void,
});
export const requirer = { package: "@usepico/test-requirer", definition: requirerDefinition };

export const statuses = (report: Host.Report["Service"]) =>
  Object.fromEntries(report.plugins.map((row) => [row.package, row.status]));

export const fixture = (name: string) => `${import.meta.dirname}/fixtures/${name}`;

// A release with nothing but plugins/, which holds each package under its name there.
const releaseWith = (packages: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const release = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${release}/plugins`);
    for (const [name, dir] of Object.entries(packages))
      yield* fs.symlink(dir, `${release}/plugins/${name}`);
    return release;
  }).pipe(Effect.provide(BunFileSystem.layer));

export const booted = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin>,
  options: { readonly homedir?: string; readonly own?: Readonly<Record<string, string>> } = {},
) =>
  Effect.flatMap(releaseWith(options.own ?? {}), (release) =>
    Layer.build(
      Host.layer({ home, homedir: options.homedir ?? `${home}/homedir`, release, plugins }),
    ),
  ).pipe(Effect.provide(BunFileSystem.layer));

export const reportOf = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin>,
  own: Readonly<Record<string, string>> = {},
) =>
  Effect.scoped(
    Effect.map(booted(home, plugins, { own }), (context) => Context.get(context, Host.Report)),
  );
