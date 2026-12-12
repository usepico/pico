import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Plugin, PluginId } from "@pico/plugin-api";
import { Config, Plugins } from "@pico/host/api";
import { builtins, homeWith } from "../test/boot.ts";
import { dirAt, writeAt } from "../test/files.ts";
import { hosted, probe } from "../test/hosted.ts";

const Failing = Plugin.api("test/failing", {});
const Stalled = Plugin.api("test/stalled", {});
const Hoard = Plugin.api("test/hoard", {});

const get = (plugin: string) => Actions.call(Config.actions.get, { plugin: PluginId.make(plugin) });

const readsFromMemory = (file: string) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const read = yield* Effect.exit(real.readFile(file));
      return FileSystem.make({
        ...real,
        readFile: (path) => (path === file ? read : real.readFile(path)),
      });
    }),
  ).pipe(Layer.provide(BunFileSystem.layer));

describe("config_get", () => {
  it.effect(
    "answers the settings a plugin started with only while core has it on, and none for each reason core turns a plugin off",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        yield* dirAt(`${home}/data`);
        yield* writeAt(`${home}/data/hoard`, "a file where test/hoard keeps its data\n");
        const stalling = yield* Deferred.make<void>();
        const booting = yield* Effect.forkChild(
          hosted(home, {
            builtins: [
              ...builtins,
              Plugin.define(Failing, {
                setup: () => Effect.fail("the config server is unreachable"),
              }),
              Plugin.define(Stalled, {
                setup: () => Effect.andThen(Deferred.succeed(stalling, undefined), Effect.never),
              }),
              Plugin.define(Hoard, { setup: () => Effect.void }),
            ],
          }),
        );
        yield* Deferred.await(stalling);
        yield* TestClock.adjust("1 minute");
        const host = yield* Fiber.join(booting);
        const { plugins } = yield* host.call(Actions.call(Plugins.actions.list, {}));
        const reasons = Object.fromEntries(
          plugins.flatMap((row) =>
            "id" in row && row.status._tag === "Off" ? [[row.id, row.status.reason._tag]] : [],
          ),
        );
        expect(reasons).toMatchObject({
          "test/needy": "Requires",
          "test/failing": "SetupFailed",
          "test/stalled": "SetupTimedOut",
          "test/hoard": "SetupFailed",
        });
        const settings = yield* Effect.forEach(
          ["test/fine", "test/needy", "test/failing", "test/stalled", "test/hoard"],
          (id) =>
            Effect.map(host.call(get(id)), (view) => [
              id,
              "settings" in view ? view.settings : "none",
            ]),
        );
        expect(Object.fromEntries(settings)).toStrictEqual({
          "test/fine": { limit: 10, greeting: "Hello" },
          "test/needy": "none",
          "test/failing": "none",
          "test/stalled": "none",
          "test/hoard": "none",
        });
      }),
  );

  it.effect(
    "gives an afterStartup work that calls it at once the settings of a plugin core turned on",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        // One op per turn runs the work the core forks before the host has built its report, as long
        // as that work waits on no I/O: config_get reads pico.toml, so the read answers from memory.
        const host = yield* Effect.provideService(
          hosted(home, { fileSystem: readsFromMemory(`${home}/user/pico.toml`) }),
          References.MaxOpsBeforeYield,
          1,
        );
        const later = yield* host.call(get("test/fine"));
        expect("settings" in later && later.settings).toStrictEqual({
          limit: 10,
          greeting: "Hello",
        });
        expect(Exit.isSuccess(host.got) && host.got.value).toStrictEqual(later);
      }),
  );
});
