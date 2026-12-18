// Boots pico/server, pico/ui and pico/layout on a real kernel in a temporary dir, beside the fixture
// plugins a test names, and runs the test's script as a probe plugin that requires pico/layout and
// pico/ui, once every plugin is up.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import {
  Decision,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { layout } from "@usepico/layout";
import { LayoutApi } from "@usepico/layout/api";
import server from "@usepico/server";
import ui from "@usepico/ui";
import { UiApi } from "@usepico/ui/api";
import alpha from "./fixtures/plugin-alpha/src/index.ts";
import beta from "./fixtures/plugin-beta/src/index.ts";
import notes from "./fixtures/plugin-notes/src/index.ts";
import opener from "./fixtures/plugin-opener/src/index.ts";
import redDrop from "./fixtures/plugin-red-drop/src/index.ts";
import shifting from "./fixtures/plugin-shifting/src/index.ts";
import solar from "./fixtures/plugin-solar/src/index.ts";
import tealPrimary from "./fixtures/plugin-teal-primary/src/index.ts";
import tools from "./fixtures/plugin-tools/src/index.ts";

const fixtures = {
  alpha,
  beta,
  notes,
  opener,
  shifting,
  solar,
  tools,
  "red-drop": redDrop,
  "teal-primary": tealPrimary,
};
type Fixture = keyof typeof fixtures;

export const deviceSource = 'module.exports.Tabs = function Tabs() { return "a stand-in"; };\n';
export const deviceSha256 = new Bun.CryptoHasher("sha256").update(deviceSource).digest("hex");

type Script<A> = Effect.Effect<
  A,
  unknown,
  HandlerServices | Scope.Scope | Uses<typeof LayoutApi.name | typeof UiApi.name>
>;

// pico/layout's subscriptions to pico/ui/opens, counted, and denied while the gate is shut.
export interface OpensGate {
  shut: boolean;
  subscriptions: number;
}

const probe = <A>(script: Script<A>, done: Deferred.Deferred<A, unknown>, gate?: OpensGate) =>
  Plugin.define(Plugin.api("test/probe", {}), {
    requires: [KernelApi, LayoutApi, UiApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        if (gate !== undefined)
          yield* Hooks.on(
            KernelApi.hooks["action-call"],
            (value) => {
              if (
                value.call.action !== UiApi.actions.opens.name ||
                value.call.by !== LayoutApi.name
              )
                return Effect.succeed(value);
              gate.subscriptions += 1;
              return Effect.succeed(
                gate.shut
                  ? { call: value.call, decision: Decision.block("the gate is shut") }
                  : value,
              );
            },
            { stage: "extend" },
          );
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

// pico/layout reads its device code from a file in the temporary dir that holds deviceSource.
export const withLayout = <A>(named: ReadonlyArray<Fixture>, script: Script<A>, gate?: OpensGate) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "pico-layout-" });
    yield* fs.writeFileString(`${root}/device.js`, deviceSource);
    const done = yield* Deferred.make<A, unknown>();
    const definitions: ReadonlyArray<readonly [string, Kernel.Enabled["definition"]]> = [
      ["server", server],
      ["ui", ui],
      ["layout", layout(Bun.pathToFileURL(`${root}/device.js`))],
      ["probe", probe(script, done, gate)],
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
