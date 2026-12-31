import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import settingsUi from "@usepico/settings-ui/ui";
import { type UiPlugin } from "@usepico/ui/client";

describe("the command that opens Settings", () => {
  it("is named under its plugin and bound to Mod+, in every sidebar", () => {
    const bindings = settingsUi.hooks
      .filter(({ hook }) => hook === "pico/keys-ui/bindings")
      .flatMap(({ run }) => run([]) as ReadonlyArray<unknown>);
    expect(bindings).toStrictEqual([{ key: "Mod+,", command: "pico/settings-ui/open" }]);
    expect(settingsUi.commands.map(({ id, label }) => [id, label])).toStrictEqual([
      ["pico/settings-ui/open", "Open settings"],
    ]);
  });

  it.effect("reveals the Settings tab, wherever it is open", () =>
    Effect.gen(function* () {
      const open = Option.getOrThrow(
        Array.findFirst(settingsUi.commands, ({ id }) => id === "pico/settings-ui/open"),
      );
      expect(yield* open.run as Effect.Effect<UiPlugin.Opened | null>).toStrictEqual({
        feature: "pico/settings-ui/settings",
        props: {},
        where: "reveal",
      });
    }),
  );
});
