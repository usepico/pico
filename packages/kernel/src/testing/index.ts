import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import {
  type ActionFailed,
  type HandlerServices,
  Hooks,
  type Kernel,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { layer } from "../layer.ts";
import type { Definition } from "../boot/plugin.ts";

export type Mounted = readonly [name: string, definition: Definition, settings?: unknown];

export type Script<A, E = ActionFailed> = Effect.Effect<
  A,
  E,
  HandlerServices | Kernel | Uses<string> | Scope.Scope
>;

export interface KernelOptions {
  readonly dir?: string;
  readonly user?: string;
  readonly homedir?: string;
  readonly handlers?: Effect.Effect<void, never, Hooks | Uses<string>>;
}

const UiApi = Plugin.api("test/ui", {});

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const makeDirectories = (paths: ReadonlyArray<string>) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    Effect.forEach(paths, (path) => fs.makeDirectory(path, { recursive: true }), {
      discard: true,
    }),
  ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// Boots plugins with their data under dir/<name>, and user and homedir under dir unless given, beside
// test/ui, which requires every one of them and the kernel, registers handlers, and runs script once
// the kernel has started.
export const withKernel = <A, E = ActionFailed>(
  plugins: ReadonlyArray<Mounted>,
  script: Script<A, E>,
  { dir, user, homedir, handlers = Effect.void }: KernelOptions = {},
): Effect.Effect<A, E, Scope.Scope> =>
  Effect.gen(function* () {
    const root = dir ?? (yield* tempDir);
    const done = yield* Deferred.make<A, E>();
    const ui: Definition = {
      ...Plugin.define(UiApi, {
        setup: () =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            yield* handlers;
            yield* Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.asVoid(
                  Effect.forkIn(
                    Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                      Deferred.done(done, exit),
                    ),
                    scope,
                  ),
                ),
              { stage: "extend" },
            );
            // Uses<string>: test/ui requires every mounted plugin, which only runtime knows.
          }) as Effect.Effect<void, never, Scope.Scope>,
      }),
      requires: [KernelApi, ...plugins.map(([, definition]) => definition.api)],
    };
    const all: ReadonlyArray<Mounted> = [...plugins, ["test-ui", ui]];
    yield* makeDirectories(all.map(([name]) => `${root}/${name}`));
    return yield* Effect.scoped(
      Effect.andThen(
        Layer.build(
          layer({
            plugins: all.map(([name, definition, settings = {}]) => ({
              definition,
              settings,
              paths: {
                data: `${root}/${name}`,
                user: user ?? `${root}/user`,
                homedir: homedir ?? `${root}/home`,
              },
            })),
          }),
        ),
        Deferred.await(done),
      ),
    );
  });

// Waits until some fiber sleeps until `millis` from now on the TestClock, by yielding, not sleeping.
export const untilSleeping = (millis: number) =>
  TestClock.testClockWith((clock) => {
    const deadline = clock.currentTimeMillisUnsafe() + millis;
    const check: Effect.Effect<void> = Effect.suspend(() =>
      clock.stateUnsafe().sleeps.some(([at]) => at === deadline)
        ? Effect.void
        : Effect.andThen(Effect.yieldNow, check),
    );
    return check;
  });

// Collects the message of each warning logged where this layer is provided.
export const warningsInto = (lines: Array<string>) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") lines.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);
