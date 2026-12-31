import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import settings from "@usepico/settings";
import { SettingsApi } from "@usepico/settings/api";
import ui from "@usepico/ui";
import themeUi from "./index.ts";

const row = Effect.map(Actions.call(SettingsApi.actions.list, {}), (rows) =>
  rows.find(({ key }) => key === "pico/theme-ui/theme"),
);

it.effect(
  "offers the theme names as one setting, on Default, and saves a name and refuses any other",
  () =>
    Effect.scoped(
      withKernel(
        [
          ["settings", settings],
          ["ui", ui],
          ["theme-ui", themeUi],
        ],
        Effect.gen(function* () {
          expect(yield* row).toStrictEqual(
            expect.objectContaining({
              owner: "pico/theme-ui",
              title: "Theme",
              default: "Default",
              value: "Default",
              schema: expect.objectContaining({
                enum: [
                  "Default",
                  "Arctic",
                  "Catppuccin",
                  "Catppuccin Frappé",
                  "Catppuccin Macchiato",
                  "Dracula",
                  "GitHub",
                  "Gruvbox",
                  "Monokai",
                  "One",
                  "Rosé Pine",
                  "Solarized",
                  "Synthwave",
                  "Tokyo Night",
                ],
              }),
            }),
          );
          const save = (name: string) =>
            Actions.call(SettingsApi.actions.save, {
              set: { "pico/theme-ui/theme": name },
              reset: [],
            });
          expect(yield* save("Dracula")).toStrictEqual({ _tag: "Saved" });
          expect((yield* row)?.value).toBe("Dracula");
          expect((yield* save("Nord"))._tag).toBe("Refused");
          expect((yield* row)?.value).toBe("Dracula");
        }),
      ),
    ),
);

it.effect("is off without pico/settings or pico/ui, and on beside both", () => {
  const statusOf = (others: ReadonlyArray<Enabled["definition"]>) =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const plugins = [themeUi, ...others].map((definition) => ({
        definition,
        paths: { data: dir, user: dir, homedir: dir },
      }));
      const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
      return statuses.find((one) => one.plugin.definition === themeUi)?.status;
    }).pipe(Effect.scoped);
  return Effect.gen(function* () {
    expect(yield* statusOf([ui, settings])).toStrictEqual({ _tag: "On" });
    for (const [missing, name] of [
      [settings, "pico/settings"],
      [ui, "pico/ui"],
    ] as const)
      expect(yield* statusOf([ui, settings].filter((one) => one !== missing))).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: [name] },
      });
  });
});
