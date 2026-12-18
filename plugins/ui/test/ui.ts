// Boots pico/ui on a real kernel in a temporary dir, beside the fixture plugins a test names, and
// runs the test's script as a probe plugin that requires pico/ui, once every plugin is up.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import {
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import ui from "@usepico/ui";
import { UiApi } from "@usepico/ui/api";
import aaaTheme from "./fixtures/plugin-aaa-theme/src/index.ts";
import alpha from "./fixtures/plugin-alpha/src/index.ts";
import beta from "./fixtures/plugin-beta/src/index.ts";
import brokenFills from "./fixtures/plugin-broken-fills/src/index.ts";
import brokenTheme from "./fixtures/plugin-broken-theme/src/index.ts";
import brokenViews from "./fixtures/plugin-broken-views/src/index.ts";
import duplicateFills from "./fixtures/plugin-duplicate-fills/src/index.ts";
import manyFills from "./fixtures/plugin-many-fills/src/index.ts";
import rejectedFills from "./fixtures/plugin-rejected-fills/src/index.ts";
import rejectedTheme from "./fixtures/plugin-rejected-theme/src/index.ts";
import rejectedViews from "./fixtures/plugin-rejected-views/src/index.ts";
import shiftingFills from "./fixtures/plugin-shifting-fills/src/index.ts";
import shiftingTheme from "./fixtures/plugin-shifting-theme/src/index.ts";
import shiftingViews from "./fixtures/plugin-shifting-views/src/index.ts";
import solar from "./fixtures/plugin-solar/src/index.ts";
import tokens from "./fixtures/plugin-tokens/src/index.ts";
import usurper from "./fixtures/plugin-usurper/src/index.ts";
import zzzTheme from "./fixtures/plugin-zzz-theme/src/index.ts";

const fixtures = {
  "aaa-theme": aaaTheme,
  alpha,
  beta,
  "broken-fills": brokenFills,
  "broken-theme": brokenTheme,
  "broken-views": brokenViews,
  "duplicate-fills": duplicateFills,
  "many-fills": manyFills,
  "rejected-fills": rejectedFills,
  "rejected-theme": rejectedTheme,
  "rejected-views": rejectedViews,
  "shifting-fills": shiftingFills,
  "shifting-theme": shiftingTheme,
  "shifting-views": shiftingViews,
  solar,
  tokens,
  usurper,
  "zzz-theme": zzzTheme,
};
type Fixture = keyof typeof fixtures;

type Script<A> = Effect.Effect<
  A,
  unknown,
  | HandlerServices
  | KernelService
  | Scope.Scope
  | Uses<typeof KernelApi.name>
  | Uses<typeof UiApi.name>
>;

const probe = <A>(script: Script<A>, done: Deferred.Deferred<A, unknown>) =>
  Plugin.define(Plugin.api("test/probe", {}), {
    requires: [KernelApi, UiApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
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
      }),
  });

export const withUi = <A>(named: ReadonlyArray<Fixture>, script: Script<A>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "pico-ui-" });
    const done = yield* Deferred.make<A, unknown>();
    const definitions: ReadonlyArray<readonly [string, Kernel.Enabled["definition"]]> = [
      ["ui", ui],
      ["probe", probe(script, done)],
      ...named.map((name) => [name, fixtures[name]] as const),
    ];
    const plugins = definitions.map(([dir, definition]) => ({
      definition,
      settings: {},
      paths: { data: `${root}/${dir}`, user: `${root}/user`, homedir: `${root}/home` },
    }));
    yield* Effect.forEach(plugins, ({ paths }) => fs.makeDirectory(paths.data), { discard: true });
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

export type Warning = { readonly message: string; readonly cause: string };

export const withWarnings = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const warnings: Array<Warning> = [];
    const logger = Logger.make<unknown, void>(({ logLevel, message, cause }) => {
      if (logLevel === "Warn")
        warnings.push({
          message: String(Array.isArray(message) ? message[0] : message),
          cause: Cause.prettyErrors(cause)
            .map((error) => error.message)
            .join("; "),
        });
    });
    return Effect.map(effect, (result) => [result, warnings] as const).pipe(
      Effect.provide(Logger.layer([logger])),
    );
  });
