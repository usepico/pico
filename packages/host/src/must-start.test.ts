import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Host from "@usepico/host";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { booted, fixture, tempHome, writeToml } from "../test/host.ts";

// Stands in for the plugin that reports the guard's problems in pico/kernel/start-check.
const reporter = (guard: Host.StartGuard): Host.HostPlugin => {
  const definition = Plugin.define(Plugin.api("test/reporter", {}), {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["start-check"],
          ({ problems }) =>
            Effect.map(guard.problems, (found) => ({ problems: [...problems, ...found] })),
          { stage: "extend" },
        );
      }),
  });
  return { package: "@acme/reporter", definition };
};

const start = (profiles: string, toml = "", own: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const home = yield* tempHome;
    yield* writeToml(home, toml);
    const guard = Host.makeStartGuard();
    const refused: Array<string> = [];
    const exit = yield* Effect.exit(
      booted(home, [reporter(guard)], {
        guard,
        own: { profiles: fixture(profiles), ...own },
        refuseStart: (problems) =>
          Effect.sync(() => refused.push(...problems.map(({ message }) => message))),
      }),
    );
    return { started: Exit.isSuccess(exit), refused };
  }).pipe(Effect.scoped);

describe("a start without pico/profiles", () => {
  it.live(
    "is refused, naming pico/profiles and why, when its setup fails, does not finish, or its module does not load",
    () =>
      Effect.gen(function* () {
        for (const [profiles, why] of [
          ["plugin-profiles-fails", "its setup failed: database is locked"],
          ["plugin-profiles-hangs", "its setup did not finish in time"],
          ["plugin-profiles-import-fails", "its module failed to load: cannot load"],
        ] as const) {
          const { started, refused } = yield* start(profiles);
          expect({ profiles, started, refused }).toStrictEqual({
            profiles,
            started: false,
            refused: [
              `pico/profiles is on but did not start: ${why}. pico does not run without it, so that no session gets a tool its profile denies.`,
            ],
          });
        }
      }),
  );

  it.live("is not refused when pico/profiles starts", () =>
    Effect.gen(function* () {
      expect(yield* start("plugin-profiles-ok")).toStrictEqual({ started: true, refused: [] });
    }),
  );

  it.live("is not refused when pico.toml turns pico/profiles off, though it would fail", () =>
    Effect.gen(function* () {
      const toml = '[plugins."@usepico/profiles"]\nenabled = false\n';
      expect(yield* start("plugin-profiles-fails", toml)).toStrictEqual({
        started: true,
        refused: [],
      });
      expect(yield* start("plugin-profiles-import-fails", toml)).toStrictEqual({
        started: true,
        refused: [],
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
        ).toStrictEqual({ started: true, refused: [] });
      }),
  );
});
