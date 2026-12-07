import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as LogLevel from "effect/LogLevel";
import * as Host from "@pico/host";
import notes from "./roots/acme/notes/src/index.ts";
import fine from "./roots/builtin/fine/src/index.ts";
import needy from "./roots/builtin/needy/src/index.ts";
import quiet from "./roots/builtin/quiet/src/index.ts";
import strict from "./roots/builtin/strict/src/index.ts";
import switchable from "./roots/builtin/switch/src/index.ts";
import browser from "./roots/defaults/browser/src/index.ts";
import after from "./roots/hooked/after/src/index.ts";
import before from "./roots/hooked/before/src/index.ts";
import first from "./roots/hooked/first/src/index.ts";
import pusher from "./roots/hooked/pusher/src/index.ts";
import impostor from "./roots/impostors/config/src/index.ts";
import model from "./roots/models/model/src/index.ts";
import other from "./roots/models/other/src/index.ts";
import namesake from "./roots/namesakes/notes/src/index.ts";
import probe from "./roots/probes/probe/src/index.ts";
import ping from "./roots/rings/ping/src/index.ts";
import pong from "./roots/rings/pong/src/index.ts";
import lister from "./roots/thieves/lister/src/index.ts";
import thief from "./roots/thieves/thief/src/index.ts";
import twin from "./roots/twins/twin/src/index.ts";
import usurper from "./roots/usurpers/config/src/index.ts";

const fixtures = `${import.meta.dirname}/roots`;

export type Builtins = Parameters<typeof Host.layer>[0]["builtins"];

type Report = Host.BootReport["Service"];

type Found<Row = Report["plugins"][number]> = Row extends { readonly _tag: "Host" }
  ? never
  : Omit<Row, "_tag">;

export const builtins: Builtins = [fine, needy, quiet, strict, switchable];

export const definitions = {
  browser,
  after,
  before,
  fine,
  first,
  impostor,
  lister,
  model,
  namesake,
  notes,
  other,
  ping,
  pong,
  probe,
  pusher,
  strict,
  thief,
  twin,
  usurper,
};

export const roots = {
  builtin: `${fixtures}/builtin`,
  unusable: `${fixtures}/unusable`,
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
  thieves: `${fixtures}/thieves`,
  readers: `${fixtures}/readers`,
  rings: `${fixtures}/rings`,
  models: `${fixtures}/models`,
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

export const booted = (home: string, given: Builtins = builtins) =>
  Effect.gen(function* () {
    const setups: Array<ReadonlyArray<unknown>> = [];
    const alerts: Array<ReadonlyArray<unknown>> = [];
    const steps: Array<Host.BootStep> = [];
    const onBootStep = (step: Host.BootStep) => Effect.sync(() => void steps.push(step));
    const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
      const lines = Array.isArray(message) ? message : [message];
      if (logLevel === "Info") setups.push(lines);
      if (LogLevel.isGreaterThanOrEqualTo(logLevel, "Warn")) alerts.push(lines);
    });
    const report = yield* Effect.scoped(
      Effect.map(Layer.build(Host.layer({ home, builtins: given, onBootStep })), (context) =>
        Context.get(context, Host.BootReport),
      ),
    ).pipe(Effect.provide(Layer.merge(Logger.layer([collector]), platform)));
    return {
      plugins: report.plugins.flatMap((row): ReadonlyArray<Found> => {
        if (row._tag === "Host") return [];
        const { _tag, ...found } = row;
        return [found];
      }),
      hosted: report.plugins.filter((row) => row._tag === "Host"),
      warnings: report.warnings,
      setups,
      alerts,
      steps,
    };
  });

export const bootFailure = (home: string, given: Builtins = builtins) =>
  Effect.flip(
    Effect.flatMap(booted(home, given), ({ plugins }) =>
      Effect.die(new Error(`expected the boot to fail, but it reported ${plugins.length} plugins`)),
    ),
  );

export const bootDefect = (home: string, given: Builtins = builtins) =>
  Effect.flatMap(Effect.exit(booted(home, given)), (exit) => {
    const defect = Exit.isFailure(exit) && Cause.hasDies(exit.cause) && Cause.squash(exit.cause);
    return defect instanceof Error
      ? Effect.succeed(defect.message)
      : Effect.die(new Error("expected the boot to die of a defect"));
  });

export const inUser = (home: string, name: string) => `${home}/user/plugins/${name}`;

export const unusable = {
  bare: `${roots.unusable}/bare`,
  broken: `${roots.unusable}/broken`,
  loose: `${roots.unusable}/loose`,
  stray: `${roots.unusable}/stray`,
};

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
