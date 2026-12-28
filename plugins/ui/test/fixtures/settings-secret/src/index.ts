import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Secret, SettingsApi } from "@usepico/settings/api";

const token = {
  key: "acme/settings-secret/token",
  title: "Linear API key",
  description: "Lets acme/settings-secret read your issues.",
} as const;

const api = Plugin.api("acme/settings-secret", {
  actions: {
    token: Action.define({
      description: "The text Secret.get gives for the key, or null while it is not set.",
      output: Schema.NullOr(Schema.String),
    }),
  },
});

export default Plugin.define(api, {
  requires: [SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Secret.define(token);
      return {
        token: {
          run: () =>
            Effect.map(Secret.get(token), (value) =>
              value === null ? null : Redacted.value(value),
            ),
        },
      };
    }),
});
