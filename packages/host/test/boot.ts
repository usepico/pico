import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as LogLevel from "effect/LogLevel";
import * as Host from "@pico/host";

const fixtures = `${import.meta.dirname}/roots`;

export const roots = {
  builtin: `${fixtures}/builtin`,
  twins: `${fixtures}/twins`,
  malformed: `${fixtures}/malformed`,
  namesakes: `${fixtures}/namesakes`,
  acme: `${fixtures}/acme`,
  misfits: `${fixtures}/misfits`,
  stalled: `${fixtures}/stalled`,
  typos: `${fixtures}/typos`,
  faceless: `${fixtures}/faceless`,
  defaults: `${fixtures}/defaults`,
  dependents: `${fixtures}/dependents`,
  impostors: `${fixtures}/impostors`,
  usurpers: `${fixtures}/usurpers`,
  probes: `${fixtures}/probes`,
  settings: `${fixtures}/settings`,
  hooked: `${fixtures}/hooked`,
};

export const platform = Layer.merge(BunFileSystem.layer, BunPath.layer);

export const homeWith = (
  options: {
    readonly toml?: string;
    readonly user?: Readonly<Record<string, string>>;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped();
    if (options.toml !== undefined) {
      yield* fs.makeDirectory(`${home}/user`);
      yield* fs.writeFileString(`${home}/user/pico.toml`, options.toml);
    }
    if (options.user !== undefined) {
      yield* fs.makeDirectory(`${home}/user/plugins`, { recursive: true });
      for (const [name, target] of Object.entries(options.user))
        yield* fs.symlink(target, `${home}/user/plugins/${name}`);
    }
    return home;
  }).pipe(Effect.provide(platform));

export const booted = (home: string, builtins: string = roots.builtin) =>
  Effect.gen(function* () {
    const setups: Array<ReadonlyArray<unknown>> = [];
    const alerts: Array<ReadonlyArray<unknown>> = [];
    const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
      const lines = Array.isArray(message) ? message : [message];
      if (logLevel === "Info") setups.push(lines);
      if (LogLevel.isGreaterThanOrEqualTo(logLevel, "Warn")) alerts.push(lines);
    });
    const report = yield* Effect.scoped(
      Effect.map(Layer.build(Host.layer({ home, builtins })), (context) =>
        Context.get(context, Host.BootReport),
      ),
    ).pipe(Effect.provide(Layer.merge(Logger.layer([collector]), platform)));
    return {
      plugins: report.plugins.flatMap((row) =>
        row._tag === "Directory"
          ? [{ dir: row.dir, ...(row.id === undefined ? {} : { id: row.id }), status: row.status }]
          : [],
      ),
      hosted: report.plugins.filter((row) => row._tag === "Host"),
      warnings: report.warnings,
      setups,
      alerts,
    };
  });

export const bootFailure = (home: string, builtins: string = roots.builtin) =>
  Effect.flip(
    Effect.flatMap(booted(home, builtins), ({ plugins }) =>
      Effect.die(new Error(`expected the boot to fail, but it reported ${plugins.length} plugins`)),
    ),
  );

export const builtin = (name: string) => `${roots.builtin}/${name}`;

type Row = { readonly id?: string; readonly status: unknown };

export const statusOf = (
  report: { readonly plugins: ReadonlyArray<Row>; readonly hosted?: ReadonlyArray<Row> },
  id: string,
) => [...(report.hosted ?? []), ...report.plugins].find((plugin) => plugin.id === id)?.status;

export const setUp = (report: { readonly setups: ReadonlyArray<ReadonlyArray<unknown>> }) =>
  report.setups.map(([line]) => line);

export const fieldsOf = (error: object) => Object.fromEntries(Object.entries(error));

export const exists = (path: string) =>
  FileSystem.FileSystem.use((fs) => fs.exists(path)).pipe(Effect.provide(platform));
