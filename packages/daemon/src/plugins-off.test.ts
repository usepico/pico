import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { pluginsOff } from "@usepico/daemon/plugins-off";
import { pluginsOffText } from "@usepico/daemon/plugins-off-text";

const off = (reason: string) => ({ _tag: "Off", reason, problem: true });

const rows = [
  ...Array.from({ length: 6 }, (_, index) => ({
    package: `@usepico/p${index}`,
    name: `pico/p${index}`,
    status: off("restricted"),
  })),
  // A user plugin that did not load, under a scope pico's own plugins use.
  { package: "@usepico/custom-user", name: null, status: off("restricted") },
  // A user plugin that loaded and then failed has the name it gives itself.
  { package: "@usepico/loaded-user", name: "me/loaded", status: off("restricted") },
  // A name in pico's namespace does not make a package one of pico's own.
  { package: "@me/squatter", name: "pico/squatter", status: off("restricted") },
];

const current = JSON.stringify({ page: "0123456789ab", previous: null, pid: 42, plugins: rows });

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
            "    restricted",
          ].join("\n"),
        );
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
