import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
});
