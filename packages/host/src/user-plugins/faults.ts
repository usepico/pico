// oxlint-disable import/no-nodejs-modules -- an exit listener cannot wait for an effect, so the record is written with node:fs.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { UserFolder } from "./user-folders.ts";

const Phase = Schema.Literals(["module", "setup"]);
type Phase = typeof Phase.Type;

// The state of the daemon a launcher started: the user plugin it is running code of, and the user
// plugins that ended a daemon of this launcher. A start by another launcher is a start the user asked
// for, and holds none of it.
const Record = Schema.fromJsonString(
  Schema.Struct({
    launcher: Schema.String,
    loading: Schema.NullOr(Schema.Struct({ package: Schema.String, phase: Phase })),
    off: Schema.Array(Schema.Struct({ package: Schema.String, reason: Schema.String })),
  }),
);
type Record = typeof Record.Type;

const recordFile = (home: string) => `${home}/state/plugin-faults.json`;

const written = (home: string, record: Record) => {
  const file = recordFile(home);
  const next = `${file}.next`;
  mkdirSync(`${home}/state`, { recursive: true });
  writeFileSync(next, Schema.encodeSync(Record)(record), { mode: 0o600 });
  renameSync(next, file);
};

const earlierRecord = (home: string): Record | undefined => {
  try {
    return Result.getOrThrow(Schema.decodeResult(Record)(readFileSync(recordFile(home), "utf8")));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      process.stderr.write(`pico: ignoring ${recordFile(home)}: ${oneLine(String(error))}\n`);
    return undefined;
  }
};

const unexplained = (phase: Phase) =>
  `pico ended while it was ${phase === "module" ? "loading its module" : "starting it"}, a kill from outside looks the same; run pico restart to try it again`;

const oneLine = (text: string) => text.replaceAll(/\s*\n\s*/gu, " ").trim();

const fix = "fix it, then run pico restart";

const exitCodes = { failure: 1, restart: 3 };

interface Frame {
  readonly package: string;
  readonly at: string;
}

const frameLine = /^\s*at .*?\(?(\/[^()\s]*?):(\d+):\d+\)?$/u;

// The innermost frame of the stack that lies in a user plugin's folder, as written in the home or as
// its real path. Frames of pico, effect and Bun name nobody.
const frameInPlugin = (
  stack: string | undefined,
  folders: ReadonlyArray<UserFolder>,
  home: string,
): Frame | undefined => {
  const places = folders.flatMap(({ folder, package: pkg, plugin }) =>
    Result.isSuccess(plugin)
      ? [`${home}/${folder}/`, `${plugin.success.dir}/`].map((prefix) => ({
          prefix,
          pkg,
          name: folder.split("/").at(-1) ?? folder,
        }))
      : [],
  );
  for (const line of stack?.split("\n") ?? []) {
    const match = frameLine.exec(line);
    const file = match?.[1];
    const place =
      file === undefined ? undefined : places.find(({ prefix }) => file.startsWith(prefix));
    if (place !== undefined && file !== undefined)
      return {
        package: place.pkg,
        at: `${place.name}/${file.slice(place.prefix.length)}:${match?.[2]}`,
      };
  }
  return undefined;
};

interface Faults {
  // The plugins that ended an earlier daemon of this launcher, with why. They stay off until a start
  // the user asks for.
  readonly off: ReadonlyMap<string, string>;
  readonly loading: (pkg: string, phase: Phase) => Effect.Effect<void>;
  readonly idle: Effect.Effect<void>;
}

const inert: Faults = { off: new Map(), loading: () => Effect.void, idle: Effect.void };

// Records which user plugin's code is about to run before it runs, and names the plugin when it ends
// the process. Reading the record and listening end with the layer's scope. Without a launcher nothing
// starts the daemon again, so there is nothing to record.
export const openFaults = (options: {
  readonly home: string;
  readonly launcher: string | undefined;
  readonly folders: ReadonlyArray<UserFolder>;
}) =>
  Effect.gen(function* () {
    const { home, launcher, folders } = options;
    if (launcher === undefined) return inert;
    const earlier = earlierRecord(home);
    const kept = earlier?.launcher === launcher ? earlier : undefined;
    let record: Record = {
      launcher,
      loading: null,
      off: [
        ...(kept?.off ?? []),
        ...(kept?.loading
          ? [{ package: kept.loading.package, reason: unexplained(kept.loading.phase) }]
          : []),
      ],
    };
    const save = (next: Record): boolean => {
      try {
        written(home, next);
        record = next;
        return true;
      } catch (error) {
        process.stderr.write(`pico: could not write ${recordFile(home)}: ${String(error)}\n`);
        return false;
      }
    };
    save(record);
    // True when the plugin is off from now on, and so the end brings pico back with it off.
    const blame = (frame: Frame | undefined, reason: (at: string) => string): boolean =>
      frame !== undefined &&
      !record.off.some(({ package: pkg }) => pkg === frame.package) &&
      save({
        launcher,
        loading: null,
        off: [...record.off, { package: frame.package, reason: reason(frame.at) }],
      });
    const onExit = (code: number) => {
      const frame = frameInPlugin(new Error().stack, folders, home);
      if (blame(frame, (at) => `its code called process.exit(${code}) at ${at}; ${fix}`))
        process.exitCode = exitCodes.restart;
    };
    const named = (error: unknown) =>
      error instanceof Error
        ? { stack: error.stack, text: oneLine(error.message) }
        : { stack: undefined, text: "" };
    const onThrown = (error: unknown) => {
      const { stack, text } = named(error);
      blame(
        frameInPlugin(stack, folders, home),
        (at) => `it threw "${text}" and nothing caught it, at ${at}; ${fix}`,
      );
    };
    // A listener for this stops Bun from ending the process, so it ends it as Bun does.
    const onRejected = (reason: unknown) => {
      const { stack, text } = named(reason);
      blame(
        frameInPlugin(stack, folders, home),
        (at) => `it rejected a promise with "${text}" that nothing handled, at ${at}; ${fix}`,
      );
      process.stderr.write(`${Bun.inspect(reason)}\n`);
      process.exit(exitCodes.failure);
    };
    process.on("exit", onExit);
    process.on("uncaughtExceptionMonitor", onThrown);
    process.on("unhandledRejection", onRejected);
    yield* Effect.addFinalizer((exit) =>
      Effect.sync(() => {
        process.off("exit", onExit);
        process.off("uncaughtExceptionMonitor", onThrown);
        process.off("unhandledRejection", onRejected);
        if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
          rmSync(recordFile(home), { force: true });
        else save({ ...record, loading: null });
      }),
    );
    return {
      off: new Map(record.off.map(({ package: pkg, reason }) => [pkg, reason])),
      loading: (pkg, phase) =>
        Effect.sync(() => void save({ ...record, loading: { package: pkg, phase } })),
      idle: Effect.sync(() => void save({ ...record, loading: null })),
    } satisfies Faults;
  });
