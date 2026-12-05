import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Plugins } from "@pico/host/api";
import { answered } from "./call-command.ts";
import { Refused } from "./exit-code.ts";
import { prettyJson } from "./json-text.ts";
import { pluginsText } from "./plugins-text.ts";
import { print } from "./stdout.ts";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Print the action's output as JSON"),
);

const pluginArgument = Argument.String("plugin").pipe(
  Argument.withDescription("The plugin's id, such as acme/notes"),
);

// Plugin.api derives each action's input JSON Schema as @pico/host/api loads, about 6 ms that call,
// subscribe and daemon info do not need to pay.
const hostApi = Effect.promise(() => import("@pico/host/api"));

type WriteResult = typeof Plugins.actions.enable.output.Type;

const writtenText = (
  written: WriteResult,
  plugin: string,
  enabled: boolean,
): Effect.Effect<string, Refused> => {
  switch (written._tag) {
    case "Written":
      return Effect.succeed(
        `wrote enabled = ${enabled} for ${plugin} in pico.toml; it takes effect when the daemon restarts`,
      );
    case "Conflict":
      return Effect.fail(
        new Refused({
          code: "conflict",
          message:
            "pico.toml changed while the daemon wrote it, so nothing was written; run it again",
        }),
      );
  }
};

const statusCommand = Command.make(
  "status",
  { json: jsonFlag },
  Effect.fnUntraced(function* ({ json }) {
    const { Plugins } = yield* hostApi;
    const output = yield* answered({ action: Plugins.actions.list.name, input: {} });
    if (json) return yield* print(yield* prettyJson(output));
    const list = yield* Effect.orDie(
      Schema.decodeUnknownEffect(Plugins.actions.list.output)(output),
    );
    yield* print(pluginsText(list));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "List each plugin with whether it is on and why it is off, the boot warnings, and whether a restart is pending.",
  ),
);

const switchCommand = (verb: "enable" | "disable", enabled: boolean) =>
  Command.make(
    verb,
    { plugin: pluginArgument, json: jsonFlag },
    Effect.fnUntraced(function* ({ plugin, json }) {
      const { Plugins } = yield* hostApi;
      const output = yield* answered({ action: Plugins.actions[verb].name, input: { plugin } });
      if (json) yield* print(yield* prettyJson(output));
      const written = yield* Effect.orDie(
        Schema.decodeUnknownEffect(Plugins.actions[verb].output)(output),
      );
      const text = yield* writtenText(written, plugin, enabled);
      if (!json) yield* print(text);
    }, Effect.scoped),
  ).pipe(
    Command.withDescription(
      `Write enabled = ${enabled} in the plugin's table in pico.toml. It takes effect when the daemon restarts.`,
    ),
  );

export const pluginsCommand = Command.make("plugins").pipe(
  Command.withDescription("Show plugins, or turn one on or off."),
  Command.withSubcommands([
    statusCommand,
    switchCommand("enable", true),
    switchCommand("disable", false),
  ]),
);
