import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type * as Host from "@usepico/host";
import * as Kernel from "@usepico/kernel";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { untilSleeping } from "@usepico/kernel/testing";
import { booted, fixture, tempHome, writeToml } from "../test/host.ts";

const refusal = (why: string) =>
  `pico/profiles is on but did not start: ${why}. pico does not run without it, so that no session gets a tool its profile denies.`;

const start = (
  profiles: string,
  toml = "",
  own: Readonly<Record<string, string>> = {},
  extra: ReadonlyArray<Host.HostPlugin> = [],
) =>
  Effect.gen(function* () {
    const home = yield* tempHome;
    yield* writeToml(home, toml);
    const refused: Array<string> = [];
    const exit = yield* Effect.exit(
      booted(home, extra, {
        own: { profiles: fixture(profiles), ...own },
        refuseStart: (problems) =>
          Effect.sync(() => refused.push(...problems.map(({ message }) => message))),
      }),
    );
    const failed = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
    const failure =
      failed instanceof Kernel.StartRefused ? failed.problems.map(({ message }) => message) : [];
    return { started: Exit.isSuccess(exit), refused, failure };
  }).pipe(Effect.scoped);

// A plugin that answers no problems in start-check and reacts to started, which a refusal must outlast.
const bystander = (ran: Array<string>): Host.HostPlugin => ({
  package: "@acme/bystander",
  definition: Plugin.define(Plugin.api("test/bystander", {}), {
    requires: [KernelApi],
    setup: () =>
      Hooks.on(KernelApi.hooks["start-check"], () => Effect.succeed({ problems: [] }), {
        stage: "extend",
      }).pipe(
        Effect.andThen(
          Hooks.on(KernelApi.hooks.started, () => Effect.sync(() => void ran.push("started")), {
            stage: "extend",
          }),
        ),
        Effect.as({}),
      ),
  }),
});

describe("a start without pico/profiles", () => {
  it.live(
    "is refused, naming pico/profiles and why, when its setup fails or throws, or its module does not load",
    () =>
      Effect.gen(function* () {
        for (const [profiles, why] of [
          ["plugin-profiles-fails", "its setup failed: database is locked"],
          ["plugin-profiles-throws", "its setup failed: cannot start"],
          ["plugin-profiles-import-fails", "its module failed to load: cannot load"],
        ] as const) {
          const { started, refused } = yield* start(profiles);
          expect({ profiles, started, refused }).toStrictEqual({
            profiles,
            started: false,
            refused: [refusal(why)],
          });
        }
      }),
  );

  it.effect("is refused for the setup time limit when its setup never ends", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(start("plugin-profiles-hangs"));
      yield* untilSleeping(10_000);
      yield* untilSleeping(3_600_000);
      yield* TestClock.adjust("10 seconds");
      const { started, refused } = yield* Fiber.join(fiber);
      expect({ started, refused }).toStrictEqual({
        started: false,
        refused: [refusal("its setup did not finish in time")],
      });
    }),
  );

  it.live(
    "is refused before any started handler runs, though a start-check handler answers no problems",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { started, refused } = yield* start("plugin-profiles-fails", "", {}, [
          bystander(ran),
        ]);
        expect({ started, refused, ran }).toStrictEqual({
          started: false,
          refused: [refusal("its setup failed: database is locked")],
          ran: [],
        });
      }),
  );

  it.live("names pico/profiles beside the problems a start-check handler found", () =>
    Effect.gen(function* () {
      const refuser: Host.HostPlugin = {
        package: "@acme/refuser",
        definition: Plugin.define(Plugin.api("test/refuser", {}), {
          requires: [KernelApi],
          setup: () =>
            Hooks.on(
              KernelApi.hooks["start-check"],
              ({ problems }) =>
                Effect.succeed({
                  problems: [...problems, { plugins: [], message: "refuser is wrong" }],
                }),
              { stage: "extend" },
            ).pipe(Effect.as({})),
        }),
      };
      const { started, refused, failure } = yield* start("plugin-profiles-fails", "", {}, [
        refuser,
      ]);
      const both = ["refuser is wrong", refusal("its setup failed: database is locked")];
      expect({ started, refused, failure }).toStrictEqual({
        started: false,
        refused: both,
        failure: both,
      });
    }),
  );

  it.effect(
    "is refused for the setup time limit, not for the failure it ends with after the kernel gave up on it",
    () =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          start("plugin-profiles-late", "", { slow: fixture("plugin-slow") }),
        );
        yield* untilSleeping(10_000);
        yield* untilSleeping(12_000);
        yield* TestClock.adjust("10 seconds");
        yield* untilSleeping(2000);
        yield* untilSleeping(5000);
        yield* TestClock.adjust("5 seconds");
        const { started, refused } = yield* Fiber.join(fiber);
        expect({ started, refused }).toStrictEqual({
          started: false,
          refused: [refusal("its setup did not finish in time")],
        });
      }),
  );

  it.live("is not refused when pico/profiles starts, and the started handlers run", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      expect(yield* start("plugin-profiles-ok", "", {}, [bystander(ran)])).toStrictEqual({
        started: true,
        refused: [],
        failure: [],
      });
      expect(ran).toStrictEqual(["started"]);
    }),
  );

  it.live("is not refused when pico.toml turns pico/profiles off, though it would fail", () =>
    Effect.gen(function* () {
      const toml = '[plugins."@usepico/profiles"]\nenabled = false\n';
      expect(yield* start("plugin-profiles-fails", toml)).toStrictEqual({
        started: true,
        refused: [],
        failure: [],
      });
      expect(yield* start("plugin-profiles-import-fails", toml)).toStrictEqual({
        started: true,
        refused: [],
        failure: [],
      });
    }),
  );

  it.live("is refused for a module that does not load, also while @usepico/tools is off", () =>
    Effect.gen(function* () {
      const { started, refused } = yield* start(
        "plugin-profiles-import-fails",
        '[plugins."@usepico/tools"]\nenabled = false\n',
      );
      expect({ started, refused }).toStrictEqual({
        started: false,
        refused: [refusal("its module failed to load: cannot load")],
      });
    }),
  );

  it.live(
    "is not refused when a plugin that pico/profiles requires is off, though it would fail",
    () =>
      Effect.gen(function* () {
        const toml = '[plugins."@acme/plugin-quiet"]\nenabled = false\n';
        expect(
          yield* start("plugin-profiles-needs-quiet", toml, { quiet: fixture("plugin-quiet") }),
        ).toStrictEqual({ started: true, refused: [], failure: [] });
      }),
  );
});
