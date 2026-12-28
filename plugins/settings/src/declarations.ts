import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Hooks, Kernel, type PluginName } from "@usepico/kernel-api";
import { SettingsApi } from "./api.ts";
import type { Declared, DeclaredSecret } from "./values.ts";

type Declaration = (typeof SettingsApi.hooks.define.value.Type)[number];

// One schema and its definitions as a document of its own.
const jsonSchemaOf = (schema: Schema.Codec<unknown, Schema.Json>): Schema.Json => {
  const { schema: root, definitions } = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  });
  return Schema.decodeUnknownSync(Schema.Json)(
    Object.keys(definitions).length === 0 ? root : { ...root, $defs: definitions },
  );
};

const declared = (owner: PluginName, each: Declaration): Result.Result<Declared, string> =>
  Result.gen(function* () {
    const fallback = yield* Result.mapError(
      Result.try(() => Schema.encodeUnknownSync(each.schema)(each.default)),
      (error) => `its default does not fit its schema: ${String(error)}`,
    );
    const jsonSchema = yield* Result.mapError(
      Result.try(() => jsonSchemaOf(each.schema)),
      (error) => `its schema has no JSON Schema: ${String(error)}`,
    );
    return {
      owner,
      key: each.key,
      title: each.title,
      description: each.description,
      schema: each.schema,
      jsonSchema,
      default: fallback,
      restart: each.restart === true,
    };
  });

// Longest one plugin's define handlers together may take.
const collectionCap = Duration.seconds(10);

// The settings of one plugin, from its own define handlers, so that another plugin's handler that never
// returns costs only that plugin's settings.
const collectSettings = (owner: PluginName) =>
  Effect.gen(function* () {
    const ran = yield* Hooks.run(SettingsApi.hooks.define, [], { plugins: [owner] }).pipe(
      Effect.timeoutOption(collectionCap),
    );
    if (Option.isNone(ran)) {
      yield* Effect.logWarning(
        `the settings of ${owner} are left out: its pico/settings/define handlers did not return within ${Duration.format(collectionCap)}`,
      );
      return new Map<string, Declared>() as ReadonlyMap<string, Declared>;
    }
    const all = ran.value;
    const counts = Map.groupBy(all, ({ key }) => key);
    const found = new Map<string, Declared>();
    for (const each of all) {
      const problem =
        !each.key.startsWith(`${owner}/`) || each.key.length === owner.length + 1
          ? `a plugin can declare only keys that start with its own name, ${owner}/`
          : (counts.get(each.key)?.length ?? 0) > 1
            ? "it is declared more than once"
            : undefined;
      const made = problem === undefined ? declared(owner, each) : Result.fail(problem);
      if (Result.isFailure(made)) {
        yield* Effect.logWarning(
          `the setting ${each.key} of ${owner} is left out: ${made.failure}`,
        );
        continue;
      }
      found.set(each.key, made.success);
    }
    return found as ReadonlyMap<string, Declared>;
  });

const collectSecrets = (owner: PluginName) =>
  Effect.gen(function* () {
    const ran = yield* Hooks.run(SettingsApi.hooks["define-secret"], [], { plugins: [owner] }).pipe(
      Effect.timeoutOption(collectionCap),
    );
    const found = new Map<string, DeclaredSecret>();
    if (Option.isNone(ran)) {
      yield* Effect.logWarning(
        `the secrets of ${owner} are left out: its pico/settings/define-secret handlers did not return within ${Duration.format(collectionCap)}`,
      );
      return found as ReadonlyMap<string, DeclaredSecret>;
    }
    const counts = Map.groupBy(ran.value, ({ key }) => key);
    for (const each of ran.value) {
      const problem =
        !each.key.startsWith(`${owner}/`) || each.key.length === owner.length + 1
          ? `a plugin can declare only keys that start with its own name, ${owner}/`
          : (counts.get(each.key)?.length ?? 0) > 1
            ? "it is declared more than once"
            : undefined;
      if (problem !== undefined) {
        yield* Effect.logWarning(`the secret ${each.key} of ${owner} is left out: ${problem}`);
        continue;
      }
      found.set(each.key, { owner, ...each });
    }
    return found as ReadonlyMap<string, DeclaredSecret>;
  });

// What one plugin declares. A key that is both a secret and a setting stays a secret only, so that no value
// of a secret is ever kept in a setting.
const collect = (owner: PluginName) =>
  Effect.gen(function* () {
    const [settings, secrets] = yield* Effect.all([collectSettings(owner), collectSecrets(owner)], {
      concurrency: "unbounded",
    });
    const kept = new Map(settings);
    for (const key of secrets.keys()) {
      if (!kept.delete(key)) continue;
      yield* Effect.logWarning(
        `the setting ${key} of ${owner} is left out: the same key is declared as a secret`,
      );
    }
    return { settings: kept as ReadonlyMap<string, Declared>, secrets };
  });

export const makeDeclarations = Effect.gen(function* () {
  const byOwner = yield* Cache.make({
    capacity: 1024,
    lookup: collect,
    requireServicesAt: "lookup",
  });
  const of = (owner: PluginName) => Cache.get(byOwner, owner);
  return {
    // The setting a key names, or undefined when no plugin that is on declares it. Waits only for the
    // plugin the key names.
    find: (key: string) =>
      Effect.gen(function* () {
        const owner = (yield* Kernel.plugins).find((plugin) => key.startsWith(`${plugin}/`));
        return owner === undefined ? undefined : (yield* of(owner)).settings.get(key);
      }),
    // The settings of every plugin that is on.
    all: Effect.gen(function* () {
      const plugins = yield* Kernel.plugins;
      const each = yield* Effect.forEach(plugins, of, { concurrency: "unbounded" });
      return each.flatMap((found) => [...found.settings.values()]);
    }),
    findSecret: (key: string) =>
      Effect.gen(function* () {
        const owner = (yield* Kernel.plugins).find((plugin) => key.startsWith(`${plugin}/`));
        return owner === undefined ? undefined : (yield* of(owner)).secrets.get(key);
      }),
    allSecrets: Effect.gen(function* () {
      const plugins = yield* Kernel.plugins;
      const each = yield* Effect.forEach(plugins, of, { concurrency: "unbounded" });
      return each.flatMap((found) => [...found.secrets.values()]);
    }),
  };
});
