import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Host from "@usepico/host";
import { booted, fixture, readFile, type Restricted } from "./host.ts";
import { manifest } from "./user-plugins.ts";

export const recordFile = (home: string) => `${home}/state/plugin-faults.json`;

export const start = (
  home: string,
  launcher: string | undefined,
  plugins: ReadonlyArray<Host.HostPlugin> = [],
  onRelease?: (release: string) => void,
  restricted?: Restricted,
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer((exit) => Scope.close(scope, exit));
    const context = yield* Scope.provide(
      booted(home, plugins, {
        launcher,
        onRelease,
        ...(restricted === undefined ? {} : { restricted }),
      }),
      scope,
    );
    return { report: Context.get(context, Host.Report), scope };
  });

export const Written = Schema.fromJsonString(
  Schema.Struct({
    loading: Schema.NullOr(Schema.Struct({ package: Schema.String, phase: Schema.String })),
    off: Schema.Array(Schema.Struct({ package: Schema.String, reason: Schema.String })),
  }),
);

export const written = (home: string) =>
  Effect.map(readFile(recordFile(home)), Schema.decodeUnknownSync(Written));

// Opens a gate that the plugins named here wait on, and opens whatever is still shut at the end.
export const gates = (...names: ReadonlyArray<string>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const opens = new Map<string, () => void>();
      const promises = Object.fromEntries(
        names.map((name) => [
          name,
          new Promise<void>((resolve) => {
            opens.set(name, resolve);
          }),
        ]),
      );
      Reflect.set(globalThis, "gates", promises);
      return (name: string) => opens.get(name)?.();
    }),
    (open) =>
      Effect.sync(() => {
        for (const name of names) open(name);
        Reflect.deleteProperty(globalThis, "gates");
      }),
  );

export const gatedModule = (name: string) => ({
  "package.json": manifest(`@me/${name}`),
  "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
await Reflect.get(globalThis, "gates").${name};
export default { ...quiet, api: { ...quiet.api, name: "me/${name}" } };
`,
});

export const gatedSetup = (name: string, uninterruptible = false) => ({
  "package.json": manifest(`@me/${name}`),
  "index.ts": `import quiet from "${fixture("plugin-quiet")}/src/index.ts";
import { gatedSetup } from "${fixture("plugin-gated")}/src/index.ts";
export default { ...quiet, api: { ...quiet.api, name: "me/${name}" }, setup: gatedSetup("${name}", ${uninterruptible}) };
`,
});

// The default Clock reference is the live clock, which a test clock never replaces in this context.
const realTime = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, Clock.Clock, Context.get(Context.empty(), Clock.Clock));

export const pause = (millis: number) => realTime(Effect.sleep(millis));

export const loadingOf = (home: string, pkg: string, phase: string) =>
  realTime(
    Effect.gen(function* () {
      for (;;) {
        const now = yield* Effect.orElseSucceed(written(home), () => undefined);
        if (now?.loading?.package === pkg && now.loading.phase === phase) return;
        yield* Effect.sleep("20 millis");
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.die(`${pkg} is not loading its ${phase}`),
      }),
    ),
  );

export const startedInBackground = (
  home: string,
  plugins: ReadonlyArray<Host.HostPlugin> = [],
  onRelease?: (release: string) => void,
) => Effect.forkScoped(start(home, "77", plugins, onRelease));

// What process.exit does to the exit listeners, without ending the test process.
// Bun keeps an exit code that is set back to undefined, so the code is 0 before and after.
export const exitedWith = (code: number) => {
  process.exitCode = 0;
  process.emit("exit", code);
  const after = process.exitCode;
  process.exitCode = 0;
  return after;
};

// Takes the other listeners of an event off while a test runs, as vitest's would keep pico from
// acting as it does in a daemon.
export const alone = (event: "uncaughtException" | "unhandledRejection") =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const others = process.listeners(event);
      process.removeAllListeners(event);
      return others;
    }),
    (others) =>
      Effect.sync(() => {
        process.removeAllListeners(event);
        for (const other of others) process.on(event, other);
      }),
  );

export const thrownAt = (message: string, frames: ReadonlyArray<string>) =>
  Object.assign(new Error(message), { stack: [`Error: ${message}`, ...frames].join("\n") });

export const threw = (error: unknown) =>
  process.emit("uncaughtExceptionMonitor", error as Error, "uncaughtException");
