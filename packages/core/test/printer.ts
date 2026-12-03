import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

export const Printer = Plugin.api("test/printer", {
  actions: {
    status: Action.query({
      description: "Read the printer's status.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ ready: Schema.Boolean }),
    }),
    print: Action.command({
      description: "Print a test page.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
    reprint: Action.command({
      description: "Print the last page again.",
      expose: "eager",
      replaySafe: true,
      input: Schema.Struct({}),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
  },
});

type Page = Effect.Effect<{ readonly pages: number }>;

export const printer = (
  handlers: {
    readonly status?: Effect.Effect<{ readonly ready: boolean }>;
    readonly print?: Page;
    readonly reprint?: Page;
  } = {},
) =>
  Plugin.define(Printer, {
    setup: () =>
      Effect.succeed({
        status: { run: () => handlers.status ?? Effect.succeed({ ready: true }) },
        print: { run: () => handlers.print ?? Effect.succeed({ pages: 1 }) },
        reprint: { run: () => handlers.reprint ?? Effect.succeed({ pages: 1 }) },
      }),
  });
