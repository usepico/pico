import * as Schema from "effect/Schema";
import { Action, Hook, Plugin, PluginName } from "@usepico/kernel-api";

export const Sha256 = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, { expected: "a sha256 in 64 lowercase hex digits" }),
).pipe(Schema.brand("Sha256"));
export type Sha256 = typeof Sha256.Type;

export const AbsolutePath = Schema.String.check(
  Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|[\\/]{2})/u, {
    expected: "an absolute path, such as /Users/me/acme/ui.js",
  }),
).pipe(Schema.brand("AbsolutePath"));
export type AbsolutePath = typeof AbsolutePath.Type;

export const UiApi = Plugin.api("pico/ui", {
  hooks: {
    bundles: Hook.define({
      description:
        "Collects the bundles the phone app loads: a plugin's name and the absolute path of its front-end code, a browser ES module file in UTF-8. Only pico's own plugins add one, the ui.js that scripts/release.ts builds from their ./ui export; the desktop window has the ./ui of every plugin that is on without it. pico/ui runs this hook on an empty list on each pico/ui/list and pico/ui/source call and reads the files then, so a file may change between calls. A plugin appends its entry in an extend handler and keeps the entries already there; it requires UiApi, itself or through a plugin it requires, so turning pico/ui off turns it off. A handler that fails or returns a value the schema rejects, such as a relative path, is skipped, and its entries are left out.",
      value: Schema.Array(Schema.Struct({ plugin: PluginName, file: AbsolutePath })),
      onFailure: "skip",
    }),
  },
  actions: {
    list: Action.define({
      description:
        "Answers the bundles of the plugins that are on, in the order the bundles hook collected them: each is the plugin's name and the sha256 of its file's bytes, which pico/ui/source takes. A file pico/ui cannot read, or whose bytes are not UTF-8, is left out, with a warning in pico's log naming the plugin and the path.",
      output: Schema.Array(Schema.Struct({ plugin: PluginName, sha256: Sha256 })),
    }),
    source: Action.define({
      description:
        "Answers the text of the bundle whose file's bytes have this sha256, a browser ES module. Fails when no bundle pico/ui/list would answer has it, as after the plugin's file changed.",
      input: Schema.Struct({ sha256: Sha256 }),
      output: Schema.String,
    }),
  },
});
