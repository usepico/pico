import * as Effect from "effect/Effect";
import { saying } from "../pico.ts";
import type { PluginShots } from "./define.ts";
import { press } from "./open.ts";

const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T6P${n}`;

export const paletteUi: PluginShots = {
  plugin: "palette-ui",
  home: "own",
  prepare: (scene) =>
    Effect.gen(function* () {
      const billing = yield* scene.workspace("billing");
      yield* billing.chat(id(1), saying("Done"));
      yield* billing.chat(id(2), saying("Done"));
      yield* scene.call("pico/titles/set", { session: id(1), title: "Set up the webhook secret" });
      yield* scene.call("pico/titles/set", { session: id(2), title: "Retry the webhook" });
    }),
  shots: [
    {
      name: "box",
      act: async (page) => {
        await press(page, "k");
        await page.getByRole("dialog", { name: "Search" }).waitFor();
        await page.keyboard.type("set");
      },
      wait: 'dialog[data-command="pico/palette-ui/open"]:has-text("Set up the webhook secret"):has-text("Open settings"):has([role="option"] :text-is("Settings"))',
      shoot: ['dialog[data-command="pico/palette-ui/open"]'],
      margin: 0,
    },
  ],
};
