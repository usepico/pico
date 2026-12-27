import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { chosenOff, exists, off, on, plain, reportOf, tempHome, writeToml } from "../test/host.ts";
import { manifest, plugin } from "../test/user-plugins.ts";

describe("Host.layer with userPluginsOff", () => {
  it.effect(
    "starts only pico's own plugins: each user plugin is off for the reason, whatever its folder holds, none of its code runs, and pico.toml keeps its own reasons",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* plugin(home, "clock");
        yield* plugin(home, "quiet");
        yield* plugin(home, "torn", { "package.json": "{" });
        yield* plugin(home, "twin", { "package.json": manifest("@me/clock") });
        yield* writeToml(
          home,
          '[plugins."@me/quiet"]\nenabled = false\n[plugins."@me/gone"]\nenabled = false\n',
        );
        const reason = "pico started without user plugins";
        const { plugins, warnings } = yield* reportOf(home, [plain], {}, "exit 1", reason);
        expect(plugins.map((row) => [row.package, row.status])).toStrictEqual([
          ["@me/clock", off(reason)],
          ["@me/clock", off(reason)],
          ["@me/quiet", chosenOff("disabled in pico.toml")],
          ["@usepico/test-plain", on],
          ["user/plugins/torn", off(reason)],
        ]);
        expect(warnings).toStrictEqual(['[plugins."@me/gone"] matches no plugin']);
        expect(yield* exists(`${home}/user/plugins/clock/imported`)).toBe(false);
        expect(yield* exists(`${home}/user/plugins/quiet/imported`)).toBe(false);
      }).pipe(Effect.scoped),
  );
});
