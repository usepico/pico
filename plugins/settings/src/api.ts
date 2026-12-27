import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  Actions,
  type HandlerServices,
  Hook,
  Hooks,
  type Kernel,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";

const Codec = Schema.declare((value): value is Schema.Codec<unknown, Schema.Json> =>
  Schema.isSchema(value),
);

const Declared = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  description: Schema.String,
  schema: Codec,
  default: Schema.Unknown,
  restart: Schema.optionalKey(Schema.Literal(true)),
});

export const Problem = Schema.Struct({
  key: Schema.String,
  path: Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
  message: Schema.String,
});
export type Problem = typeof Problem.Type;

const Listed = Schema.Struct({
  owner: Schema.String,
  key: Schema.String,
  title: Schema.String,
  description: Schema.String,
  schema: Schema.Json,
  default: Schema.Json,
  value: Schema.Json,
  needsRestart: Schema.Boolean,
  invalid: Schema.NullOr(Schema.String),
});

const Key = Schema.String.annotate({
  description:
    "A setting's key: its owner's plugin name and the setting's name, such as pico/relay/url.",
});

export const SettingsApi = Plugin.api("pico/settings", {
  actions: {
    list: Action.define({
      description:
        "List every setting of the plugins that are on. A row has the plugin that owns the setting, its key, a short title, a description, its JSON Schema, its default, its value, whether it needs a restart, and invalid. The schema is self-contained: definitions are in $defs, and a type with a name is a $ref to it. Default and value are the Json that save takes. When the stored value no longer fits the schema, value is the default and invalid says why; otherwise invalid is null. needsRestart is true while the value differs from the one this start began with, for a setting that takes effect at the next start. A plugin that is off has no rows, and its saved values are kept. Waits up to 10 seconds for each plugin to declare its settings.",
      timeout: Duration.seconds(30),
      output: Schema.Array(Listed),
    }),
    get: Action.define({
      description:
        "Answer the value of one setting as the Json that save takes: the default when nothing is saved or the saved value no longer fits. Fails when no plugin that is on declares the key. Waits only for the plugin the key names.",
      timeout: Duration.seconds(15),
      input: Schema.Struct({ key: Key }),
      output: Schema.Json,
    }),
    watch: Action.define({
      description:
        "Stream the values of some settings as one object of key to value. The first item is the current values, and a save that changes one of the named keys gives the next item. A reader slower than the saves gets the latest values and may miss the ones in between. A save of another key gives none. keys null names every setting of the plugins that are on. Fails the stream when a named key is not declared by a plugin that is on.",
      stream: true,
      input: Schema.Struct({ keys: Schema.NullOr(Schema.Array(Key)) }),
      output: Schema.Record(Schema.String, Schema.Json),
    }),
    save: Action.define({
      description:
        "Save and reset settings in one step that either does all of it or none. set gives each key its new Json value, and reset puts each listed key back to its default without the owner's check. Every value is checked against the schema of its setting, with no property it does not name, and then by the plugin that owns the setting. Answers Saved, or Refused with every problem of every key: the key, the path inside the value, and a message for the person who set it. A check that fails or does not return refuses its key with a message that it could not be checked. A key that no plugin that is on declares is refused, and so is one named in both set and reset. A setting that takes effect at the next start shows needsRestart in list until it has the value of this start again.",
      timeout: Duration.seconds(30),
      input: Schema.Struct({
        set: Schema.Record(Schema.String, Schema.Json),
        reset: Schema.Array(Key),
      }),
      output: Schema.Union([
        Schema.TaggedStruct("Saved", {}),
        Schema.TaggedStruct("Refused", { problems: Schema.Array(Problem) }),
      ]),
    }),
  },
  hooks: {
    define: Hook.define({
      description:
        "Runs for each plugin that is on, to collect its settings. The value is the list of declarations so far, and a handler returns it with its own added. Use Setting.define, which registers a handler. A declaration whose key does not start with its plugin's name, or that a plugin declares twice, is left out with a warning. A handler that fails or runs past its timeout of 10 seconds costs only its own plugin's settings.",
      value: Schema.Array(Declared),
      onFailure: "skip",
    }),
    check: Hook.define({
      description:
        "Runs on save for the plugin that owns a key, once per key whose value passed its schema. The value is the key, the Json to check, and message, which starts as null. A handler for another key returns the value as it is; the one for this key returns it with message set to what is wrong, for the person who set it, or leaves it null. Use Setting.check, which registers a handler. A handler that fails or runs past its timeout refuses the key.",
      value: Schema.Struct({
        key: Schema.String,
        value: Schema.Json,
        message: Schema.NullOr(Schema.String),
      }),
      onFailure: "fail",
    }),
  },
});

export const checkTimeout = Duration.seconds(5);

export interface Setting<A> {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly schema: Schema.Codec<A, Schema.Json>;
  readonly default: A;
  readonly restart?: true;
}

const decoded = <A>(setting: Setting<A>, value: Schema.Json) =>
  Effect.orDie(Schema.decodeEffect(setting.schema)(value));

export const Setting = {
  define: <A>(setting: Setting<A>) =>
    Hooks.on(SettingsApi.hooks.define, (all) => Effect.succeed([...all, setting]), {
      stage: "extend",
    }),
  get: <A>(setting: Setting<A>) =>
    Actions.call(SettingsApi.actions.get, { key: setting.key }).pipe(
      Effect.flatMap((value) => decoded(setting, value)),
    ),
  changes: <A>(setting: Setting<A>) =>
    Effect.map(
      Actions.subscribe(SettingsApi.actions.watch, { keys: [setting.key] }),
      Stream.mapEffect((values) => decoded(setting, values[setting.key] ?? null)),
    ),
  check: <A, R extends HandlerServices | Kernel | Uses<string>>(
    setting: Setting<A>,
    check: (value: A) => Effect.Effect<string | null, unknown, R>,
  ) =>
    Hooks.on(
      SettingsApi.hooks.check,
      (asked) =>
        asked.key !== setting.key || asked.message !== null
          ? Effect.succeed(asked)
          : decoded(setting, asked.value).pipe(
              Effect.flatMap(check),
              Effect.map((message) => ({ ...asked, message })),
            ),
      { stage: "extend", timeout: checkTimeout },
    ),
};
