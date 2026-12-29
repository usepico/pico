// Boots Host.layer on a temporary home with test plugins.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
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

// A plugin that counts its setups.
export const counted = (
  options: {
    readonly defaultEnabled?: boolean;
  } = {},
) => {
  let setups = 0;
  const definition = Plugin.define(CountedApi, {
    ...options,
    setup: () =>
      Effect.sync(() => {
        setups++;
      }),
  });
  return {
    plugin: { package: "@usepico/test-counted", definition },
    setups: () => setups,
  };
};

const plainDefinition = Plugin.define(Plugin.api("test/plain", {}), { setup: () => Effect.void });
export const plain = { package: "@usepico/test-plain", definition: plainDefinition };

const requirerDefinition = Plugin.define(Plugin.api("test/requirer", {}), {
  requires: [CountedApi],
  setup: () => Effect.void,
});
export const requirer = { package: "@usepico/test-requirer", definition: requirerDefinition };

export const on = { _tag: "On" } as const;

// Off because something is wrong.
export const off = (reason: string) => ({ _tag: "Off", reason, problem: true }) as const;

// Off because pico.toml or the plugin itself says so.
export const chosenOff = (reason: string) => ({ _tag: "Off", reason, problem: false }) as const;

export const statuses = (report: Host.Report["Service"]) =>
  Object.fromEntries(report.plugins.map((row) => [row.package, row.status]));

export const fixture = (name: string) => `${import.meta.dirname}/fixtures/${name}`;

const checkout = `${import.meta.dirname}/../../..`;

const tsconfig = JSON.stringify({
  compilerOptions: {
    target: "ESNext",
    module: "Preserve",
    moduleResolution: "Bundler",
    noEmit: true,
    allowImportingTsExtensions: true,
    strict: true,
    skipLibCheck: true,
    types: ["bun"],
    typeRoots: [`${checkout}/packages/host/node_modules/@types`],
    paths: {
      "effect/*": [`${checkout}/packages/host/node_modules/effect/dist/*`],
      "@usepico/kernel-api": [`${checkout}/packages/kernel-api/src/index.ts`],
      "@usepico/wrong": ["./plugins/wrong.ts"],
    },
  },
});

// The least a page can be built from.
const shell: Readonly<Record<string, string>> = {
  "page.ts": 'document.title = "pico";\n',
  "worker.ts": "postMessage(1);\n",
  "shell.ts": `const here = import.meta.dirname;
export default {
  page: \`\${here}/page.ts\`,
  worker: \`\${here}/worker.ts\`,
  files: {},
  html: async (content) => JSON.stringify(content),
};
`,
};

// A release with plugins/, which holds each package under its name there, and what checks a user's
// plugin: the tsconfig.json and either TypeScript or a script that stands in for its tsc.
const releaseWith = (packages: Readonly<Record<string, string>>, tsc?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const release = yield* fs.makeTempDirectoryScoped();
    yield* fs.makeDirectory(`${release}/plugins`);
    for (const [name, dir] of Object.entries(packages))
      yield* fs.symlink(dir, `${release}/plugins/${name}`);
    yield* writeFile(`${release}/tsconfig.json`, tsconfig);
    yield* writeFile(`${release}/bunfig.toml`, "");
    for (const app of ["desktop", "mobile"])
      for (const [name, text] of Object.entries(shell))
        yield* writeFile(`${release}/plugins/ui/${app}/src/${name}`, text);
    yield* writeFile(`${release}/plugins/wrong.ts`, 'export const wrong: number = "5";\n');
    const modules = `${release}/packages/host/node_modules`;
    yield* fs.makeDirectory(modules, { recursive: true });
    if (tsc === undefined)
      yield* fs.symlink(
        `${checkout}/packages/host/node_modules/typescript`,
        `${modules}/typescript`,
      );
    else {
      const native = `${modules}/@typescript/typescript-${process.platform}-${process.arch}`;
      yield* writeFile(`${modules}/typescript/package.json`, "{}");
      yield* writeFile(`${native}/package.json`, "{}");
      yield* writeFile(`${native}/lib/tsc`, `#!/bin/sh\n${tsc}\n`);
      yield* fs.chmod(`${native}/lib/tsc`, 0o755);
    }
    return release;
  }).pipe(Effect.provide(BunFileSystem.layer));

export const booted = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin>,
  options: {
    readonly homedir?: string;
    readonly own?: Readonly<Record<string, string>>;
    readonly tsc?: string;
    readonly launcher?: string | undefined;
    readonly onRelease?: ((release: string) => void) | undefined;
    readonly userPluginsOff?: string;
    readonly refuseStart?: NonNullable<Parameters<typeof Host.layer>[0]["refuseStart"]>;
  } = {},
) =>
  Effect.flatMap(releaseWith(options.own ?? {}, options.tsc), (release) =>
    Effect.sync(() => options.onRelease?.(release)).pipe(
      Effect.andThen(
        Layer.build(
          Host.layer({
            home,
            homedir: options.homedir ?? `${home}/homedir`,
            release,
            version: "test",
            launcher: options.launcher,
            plugins,
            ...(options.userPluginsOff === undefined
              ? {}
              : { userPluginsOff: options.userPluginsOff }),
            ...(options.refuseStart === undefined ? {} : { refuseStart: options.refuseStart }),
          }),
        ),
      ),
    ),
  ).pipe(Effect.provide(BunServices.layer));

export const reportOf = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin>,
  own: Readonly<Record<string, string>> = {},
  tsc?: string,
  userPluginsOff?: string,
) =>
  Effect.scoped(
    Effect.map(
      booted(home, plugins, {
        own,
        ...(tsc === undefined ? {} : { tsc }),
        ...(userPluginsOff === undefined ? {} : { userPluginsOff }),
      }),
      (context) => Context.get(context, Host.Report),
    ),
  );

// What Host.checkUserPlugins finds for the home, with the release that booted gives.
export const checkedOf = (
  home: string,
  options: {
    readonly own?: Readonly<Record<string, string>>;
    readonly tsc?: string;
    readonly builtin?: ReadonlyArray<string>;
  } = {},
) =>
  Effect.flatMap(releaseWith(options.own ?? {}, options.tsc), (release) =>
    Host.checkUserPlugins({ home, release, version: "test", builtin: options.builtin ?? [] }),
  ).pipe(Effect.scoped, Effect.provide(BunServices.layer));

// Waits until the test clock holds a sleep for each given number of milliseconds from now, which tells
// that the setups under test are really waiting, however long the real work before them took.
export const untilSleeps = (...millis: ReadonlyArray<number>) =>
  TestClock.testClockWith((clock) => {
    const now = clock.currentTimeMillisUnsafe();
    const asleep = () => {
      const left = clock.stateUnsafe().sleeps.map(([at]) => at - now);
      return millis.every(
        (at) =>
          left.filter((other) => other === at).length >=
          millis.filter((other) => other === at).length,
      );
    };
    const deadline = Date.now() + 2000;
    const check: Effect.Effect<void> = Effect.suspend(() =>
      asleep()
        ? Effect.void
        : Date.now() > deadline
          ? Effect.die(`the test clock holds no sleep of ${millis.join(", ")} ms`)
          : Effect.andThen(Effect.yieldNow, check),
    );
    return check;
  });
