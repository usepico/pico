import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { answered } from "./call-command.ts";
import { Refused } from "./exit-code.ts";
import { prettyJson } from "./json-text.ts";
import { PluginsList, pluginsText, WriteResult } from "./plugins-text.ts";
import { print } from "./stdout.ts";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Print the action's output as JSON"),
);

const pluginArgument = Argument.String("plugin").pipe(
  Argument.withDescription("The plugin's id, such as acme/notes"),
);

const decodedList = Schema.decodeUnknownEffect(PluginsList);
const decodedWrite = Schema.decodeUnknownEffect(WriteResult);
const isConflict = Schema.is(Schema.TaggedStruct("Conflict", {}));

const conflict = new Refused({
  code: "conflict",
  message: "pico.toml changed while the daemon wrote it, so nothing was written; run it again",
});

const statusCommand = Command.make(
  "status",
  { json: jsonFlag },
  Effect.fnUntraced(function* ({ json }) {
    const output = yield* answered({ action: "plugins_list", input: {} });
    yield* print(
      json ? yield* prettyJson(output) : pluginsText(yield* Effect.orDie(decodedList(output))),
    );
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
      const output = yield* answered({ action: `plugins_${verb}`, input: { plugin } });
      if (json) yield* print(yield* prettyJson(output));
      if (isConflict(output)) return yield* conflict;
      if (json) return;
      yield* Effect.orDie(decodedWrite(output));
      yield* print(
        `wrote enabled = ${enabled} for ${plugin} in pico.toml; it takes effect when the daemon restarts`,
      );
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
