import { describe, expect, it } from "@effect/vitest";
import { ComposerUi } from "@usepico/composer-ui/api";
import { Theme } from "@usepico/ui/client";
import contextWindowUi from "@usepico/context-window-ui/ui";

const handlerOf = (name: string) => contextWindowUi.hooks.find(({ hook }) => hook === name);

describe("what the plugin adds to the window", () => {
  it("lists the meter after the controls other plugins listed", () => {
    expect(
      handlerOf(ComposerUi.hooks.controls.name)?.run([{ type: "acme/notes-ui/count" }]),
    ).toStrictEqual([{ type: "acme/notes-ui/count" }, { type: "pico/context-window-ui/meter" }]);
  });

  it("gives the warning a color for each appearance, under its own plugin's prefix", () => {
    const tokens = handlerOf(Theme.name)?.run({}) as Record<string, unknown>;
    expect(tokens).toStrictEqual({
      "pico-context-window-ui-warning": { light: "#a46200", dark: "#f0b04a" },
    });
  });
});
