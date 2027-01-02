// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { existsSync, readdirSync } from "node:fs";
import { FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";
import { writeFile } from "@usepico/ui-page/testing";

const repo = `${import.meta.dirname}/../../../..`;

const firstParty = readdirSync(`${repo}/plugins`).filter((folder) =>
  existsSync(`${repo}/plugins/${folder}/package.json`),
);

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""));

layer(FirstParty.firstOpen, { excludeTestServices: true, timeout: "3 minutes" })(
  "a home made with a list of first-party plugins",
  (it) => {
    it.effect(
      "runs the listed plugins and reports every other first-party plugin off, and the daemon's own one on",
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith("", ["server", "settings", "transcript"]);
          const daemon = yield* startDaemon(home);
          const rows = daemon.report.split("\n");
          expect(
            rows.filter((row) => row.endsWith(" on")).map((row) => row.split(/\s+/u)[0]),
          ).toStrictEqual([
            "@usepico/daemon",
            "@usepico/server",
            "@usepico/settings",
            "@usepico/transcript",
          ]);
          const off = rows.filter((row) =>
            /^@usepico\/\S+ +\S+ +off {2}disabled in pico\.toml$/u.test(row),
          );
          expect(off).toHaveLength(firstParty.length - 3);
        }).pipe(Effect.scoped),
    );

    it.effect(
      "fails at start with the name of the plugin and the reason when a listed plugin needs one the list leaves out",
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith("", ["server", "settings", "conversation-ui"]);
          const message = yield* failure(startDaemon(home));
          expect(message).toContain("@usepico/conversation-ui");
          expect(message).toContain("pico/transcript");
        }).pipe(Effect.scoped),
    );

    it.effect("turns on a listed plugin that is off by default, and reports it on", () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", ["server", "settings", "devices", "relay"]);
        const daemon = yield* startDaemon(home);
        expect(daemon.report).toMatch(/^@usepico\/relay +pico\/relay +on$/mu);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "fails at start naming the plugin when the extra pico.toml sets one that the list sets too",
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith(paletteOff, ["server", "settings", "ui", "palette-ui"]);
          const message = yield* failure(startDaemon(home));
          expect(message).toContain("@usepico/palette-ui");
        }).pipe(Effect.scoped),
    );

    it.effect("fails at start naming a name that is not a first-party plugin", () =>
      Effect.gen(function* () {
        const message = yield* failure(picoHomeWith("", ["transcript", "no-such-ui"]));
        expect(message).toContain("no-such-ui");
      }).pipe(Effect.scoped),
    );

    it.effect(
      "checks a start of the home that the caller built by hand, as after a change of pico.toml",
      () =>
        Effect.gen(function* () {
          const made = yield* picoHomeWith("", ["server", "settings", "transcript"]);
          const { home, release, env } = made;
          yield* writeFile(
            `${home}/user/pico.toml`,
            '[plugins."@usepico/transcript"]\nenabled = false\n',
          );
          const message = yield* failure(startDaemon({ home, release, env }));
          expect(message).toContain("@usepico/transcript");
        }).pipe(Effect.scoped),
    );
  },
);
