// oxlint-disable import/no-nodejs-modules -- an exit listener cannot wait for an effect, so the record is written with node:fs.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { UserFolder } from "./user-folders.ts";

const Phase = Schema.Literals(["module", "setup"]);
type Phase = typeof Phase.Type;

// The state of the daemon a launcher started: the user plugin it is running code of, and the user
// plugins that ended a daemon of this launcher and version. A start by another launcher, or of
// another version, such as the old one after a rollback, holds none of it.
const Record = Schema.fromJsonString(
  Schema.Struct({
    launcher: Schema.String,
    version: Schema.String,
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

const fix = "fix it, then run usepico restart";

const phaseText = (phase: Phase) =>
  phase === "module" ? "its module was loading" : "its setup ran";

const unexplained = (phase: Phase) =>
  `pico was killed or got stuck while this plugin's ${phase === "module" ? "module was loading" : "setup ran"}; if the plugin did that, ${fix}`;

const oneLine = (text: string) => text.replaceAll(/\s*\n\s*/gu, " ").trim();

const exitCodes = { failure: 1, restart: 3 };

interface Frame {
  readonly package: string;
  readonly at: string;
}

const location = /:(\d+):\d+\)?$/u;

// A frame line as the path text that may hold the file, and its line number; nothing for any other
// line, such as one of a message.
const readFrame = (line: string): { readonly body: string; readonly line: string } | undefined => {
  if (!/^\s*at /u.test(line)) return undefined;
  const end = location.exec(line);
  if (end === null) return undefined;
  return {
    body: line.slice(0, end.index).replace(/^\s*at (?:async )?/u, ""),
    line: end[1] ?? "",
  };
};

// Where the path that starts with prefix begins in the text of a frame, if it begins the text or
// follows an opening parenthesis.
const pathAt = (body: string, prefix: string): number | undefined => {
  const start = body.indexOf(prefix);
  return start === 0 || (start > 1 && body.slice(start - 2, start) === " (") ? start : undefined;
};

// The innermost frame of the stack that lies in a user plugin's folder, as written in the home or as
// its real path. A frame is `at path:1:2`, `at f (path:1:2)` or `at async f (path:1:2)`, and a path
// may hold spaces and parentheses, so the folder is looked for where a path can start. Frames of
// pico, effect and Bun name nobody.
const frameInPlugin = (
  stack: string | undefined,
  folders: ReadonlyArray<UserFolder>,
  home: string,
): Frame | undefined => {
  const places = folders
    .flatMap(({ folder, package: pkg, plugin }) =>
      Result.isSuccess(plugin)
        ? [`${home}/${folder}/`, `${plugin.success.dir}/`].map((prefix) => ({
            prefix,
            pkg,
            name: folder.split("/").at(-1) ?? folder,
          }))
        : [],
    )
    .toSorted((a, b) => b.prefix.length - a.prefix.length);
  for (const line of stack?.split("\n") ?? []) {
    const frame = readFrame(line);
    if (frame === undefined) continue;
    const { body } = frame;
    for (const { prefix, pkg, name } of places) {
      const start = pathAt(body, prefix);
      if (start !== undefined)
        return { package: pkg, at: `${name}/${body.slice(start + prefix.length)}:${frame.line}` };
    }
  }
  return undefined;
};

// Whether the stack has a frame in a file of the release outside its node_modules: pico's own code.
const hasFrameOf = (stack: string | undefined, release: string): boolean => {
  const roots = [`${release}/`, `${realpathSync(release)}/`];
  return (stack?.split("\n") ?? []).some((line) => {
    const body = readFrame(line)?.body;
    if (body === undefined) return false;
    return roots.some((root) => {
      const start = pathAt(body, root);
      return start !== undefined && !body.slice(start + root.length).includes("node_modules/");
    });
  });
};

interface Faults {
  // The plugins that ended an earlier daemon of this launcher, with why. They stay off until a start
  // the user asks for.
  readonly off: ReadonlyMap<string, string>;
  readonly loading: (pkg: string, phase: Phase) => Effect.Effect<void>;
  // The plugin's own module or setup has ended, failed, timed out or been interrupted. A late end of
  // a plugin that is no longer the one named changes nothing.
  readonly done: (pkg: string) => Effect.Effect<void>;
}

const inert: Faults = { off: new Map(), loading: () => Effect.void, done: () => Effect.void };

// A stack starts with the message, and a message may hold lines that look like frames, so only what
// follows the message is read. A message changed after the error was made is not found, and the
// whole stack is read.
const named = (error: unknown) => {
  if (!(error instanceof Error)) return { stack: undefined, text: "" };
  const { stack, message } = error;
  const at = stack?.indexOf(message) ?? -1;
  return {
    stack: stack === undefined || at < 0 ? stack : stack.slice(at + message.length),
    text: oneLine(message),
  };
};

// Records which user plugin's code is about to run before it runs, and names the plugin when it ends
// the process. Reading the record and listening end with the layer's scope. Without a launcher nothing
// starts the daemon again, and without user plugins nothing can be named, so there is nothing to
// record.
export const openFaults = (options: {
  readonly home: string;
  readonly release: string;
  readonly launcher: string | undefined;
  readonly version: string;
  readonly folders: ReadonlyArray<UserFolder>;
}) =>
  Effect.gen(function* () {
    const { home, release, launcher, version, folders } = options;
    if (launcher === undefined || folders.length === 0) return inert;
    const earlier = earlierRecord(home);
    const kept =
      earlier?.launcher === launcher && earlier.version === version ? earlier : undefined;
    let record: Record = {
      launcher,
      version,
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
    const blame = (pkg: string, reason: string): boolean =>
      !record.off.some((off) => off.package === pkg) &&
      save({ launcher, version, loading: null, off: [...record.off, { package: pkg, reason }] });
    // A frame in a plugin that is off names nobody: its code does not run, and a file of it that a
    // loading plugin imports is the loading plugin's doing.
    const framed = (stack: string | undefined) =>
      frameInPlugin(
        stack,
        folders.filter(({ package: pkg }) => !record.off.some((off) => off.package === pkg)),
        home,
      );
    // An end is judged once: an uncaught error and a rejection end with an exit that Bun runs the
    // exit listener for as well.
    let judged = false;
    const onExit = (code: number) => {
      if (judged) return;
      judged = true;
      const frame = framed(new Error().stack);
      const loading = record.loading;
      const during = loading === null ? "" : ` while ${phaseText(loading.phase)}`;
      const blamed =
        frame !== undefined
          ? blame(
              frame.package,
              `its code called process.exit(${code})${loading?.package === frame.package ? `${during},` : ""} at ${frame.at}; ${fix}`,
            )
          : loading !== null &&
            blame(
              loading.package,
              `process.exit(${code}) was called${during}, and nothing in its stack says by what; if the plugin did, ${fix}`,
            );
      if (blamed) process.exitCode = exitCodes.restart;
      else if (code === exitCodes.restart) process.exitCode = exitCodes.failure;
    };
    // An error with a frame of pico's own and none of a user plugin is pico's: nobody is named, and the
    // plugin that is loading did not cause it. Any other error may still be the loading plugin's.
    const judge = (error: unknown, reason: (text: string, at: string) => string) => {
      judged = true;
      const { stack, text } = named(error);
      const frame = framed(stack);
      if (frame !== undefined) blame(frame.package, reason(text, frame.at));
      else if (hasFrameOf(stack, release)) save({ ...record, loading: null });
    };
    const onThrown = (error: unknown) => {
      if (process.listenerCount("uncaughtException") > 0) return;
      judge(error, (text, at) => `it threw "${text}" and nothing caught it, at ${at}; ${fix}`);
    };
    // A listener for this stops Bun from ending the process, so it ends it as Bun does, unless
    // another listener, a plugin's, handles it.
    const onRejected = (reason: unknown) => {
      if (process.listenerCount("unhandledRejection") > 1) return;
      judge(
        reason,
        (text, at) => `it rejected a promise with "${text}" that nothing handled, at ${at}; ${fix}`,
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
        if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
          try {
            rmSync(recordFile(home), { force: true });
          } catch (error) {
            process.stderr.write(`pico: could not remove ${recordFile(home)}: ${String(error)}\n`);
          }
        } else save({ ...record, loading: null });
      }),
    );
    return {
      off: new Map(record.off.map(({ package: pkg, reason }) => [pkg, reason])),
      loading: (pkg, phase) =>
        Effect.sync(() => void save({ ...record, loading: { package: pkg, phase } })),
      done: (pkg) =>
        Effect.sync(() => {
          if (record.loading?.package === pkg) save({ ...record, loading: null });
        }),
    } satisfies Faults;
  });
