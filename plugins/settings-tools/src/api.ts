import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { descriptions } from "./model-text.ts";

const Text = Schema.Struct({ text: Schema.String });

export const SettingsToolsApi = Plugin.api("pico/settings-tools", {
  actions: {
    list: Action.define({
      description: descriptions.list,
      timeout: Duration.seconds(40),
      output: Text,
    }),
    save: Action.define({
      description: descriptions.save,
      timeout: Duration.seconds(80),
      input: Schema.Struct({
        set: Schema.optionalKey(
          Schema.Record(Schema.String, Schema.Json).annotate({ description: descriptions.set }),
        ),
        reset: Schema.optionalKey(
          Schema.Array(Schema.String).annotate({ description: descriptions.reset }),
        ),
      }),
      output: Text,
    }),
  },
});
