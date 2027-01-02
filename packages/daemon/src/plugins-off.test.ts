import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { pluginsOff } from "@usepico/daemon/plugins-off";
import { pluginsOffText } from "@usepico/daemon/plugins-off-text";

const off = (reason: string, restricted = false) => ({
  _tag: "Off",
  reason,
  problem: true,
  restricted,
});

const rows = [
  ...Array.from({ length: 6 }, (_, index) => ({
    package: `@usepico/p${index}`,
    name: `pico/p${index}`,
    status: off("pico runs restricted", true),
  })),
  // A user plugin that did not load, under a scope pico's own plugins use.
  { package: "@usepico/custom-user", name: null, status: off("pico runs restricted", true) },
  // A user plugin that loaded and then failed has the name it gives itself.
  { package: "@usepico/loaded-user", name: "me/loaded", status: off("pico runs restricted", true) },
  // A name in pico's namespace does not make a package one of pico's own.
  { package: "@me/squatter", name: "pico/squatter", status: off("pico runs restricted", true) },
];

const current = JSON.stringify({
  page: "0123456789ab",
  previous: null,
  pid: 42,
  plugins: rows,
  restricted: {
    id: "one",
    failures: [
      {
        restricted: false,
        at: "2027-01-01T00:00:00.000Z",
        ended: "exited with code 79 before it was ready",
        code: 79,
        problems: ['tool "count" is in both pico/a and me/b'],
      },
    ],
    home: "/home/pico",
    log: "/home/pico/logs/launcher.log",
  },
});

describe("the plugins a start turned off because of a problem", () => {
  it.effect(
    "name every user plugin, and count pico's own, whatever scope the user's package has",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        yield* fs.makeDirectory(`${home}/page`);
        yield* fs.writeFileString(`${home}/page/current.json`, current);
        expect(pluginsOffText(yield* pluginsOff(home, 42))).toBe(
          [
            "9 plugins are off:",
            "  @usepico/custom-user, @usepico/loaded-user, @me/squatter, 6 of pico's own plugins",
            "    pico runs restricted because its normal start failed. Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again:",
            "    - Normal start 1 exited with code 79 before it was ready:",
            '      - tool "count" is in both pico/a and me/b',
            "    Everything the daemon printed is in logs/launcher.log.",
          ].join("\n"),
        );
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
