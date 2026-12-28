import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Hooks, Kernel, type PluginName } from "@usepico/kernel-api";
import { SettingsApi } from "./api.ts";
import type { Declared } from "./values.ts";

interface DeclaredSecret {
  readonly owner: PluginName;
  readonly key: string;
  readonly title: string;
  readonly description: string;
}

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

// What a plugin's own handlers of a define hook gave, so that another plugin's handler that never returns
// costs only that plugin's declarations. undefined when they did not return in time.
const collected = <A extends { readonly key: string }, E, R>(
  owner: PluginName,
  what: string,
  ran: Effect.Effect<ReadonlyArray<A>, E, R>,
) =>
  Effect.gen(function* () {
    const done = yield* ran.pipe(Effect.timeoutOption(collectionCap));
    if (Option.isSome(done)) return done.value;
    yield* Effect.logWarning(
      `the ${what} of ${owner} are left out: its pico/settings/${what === "secrets" ? "define-secret" : "define"} handlers did not return within ${Duration.format(collectionCap)}`,
    );
    return undefined;
  });

// What is wrong with a key that a plugin declares among all, or undefined.
const keyProblem = (
  owner: PluginName,
  key: string,
  all: ReadonlyArray<{ readonly key: string }>,
): string | undefined =>
  !key.startsWith(`${owner}/`) || key.length === owner.length + 1
    ? `a plugin can declare only keys that start with its own name, ${owner}/`
    : all.filter((each) => each.key === key).length > 1
      ? "it is declared more than once"
      : undefined;

const collectSettings = (owner: PluginName) =>
  Effect.gen(function* () {
    const all = yield* collected(
      owner,
      "settings",
      Hooks.run(SettingsApi.hooks.define, [], { plugins: [owner] }),
    );
    const found = new Map<string, Declared>();
    for (const each of all ?? []) {
      const problem = keyProblem(owner, each.key, all ?? []);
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
    const all = yield* collected(
      owner,
      "secrets",
      Hooks.run(SettingsApi.hooks["define-secret"], [], { plugins: [owner] }),
    );
    const found = new Map<string, DeclaredSecret>();
    for (const each of all ?? []) {
      const problem = keyProblem(owner, each.key, all ?? []);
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
