import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ActionFailed, Decision, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { type Problem, SettingsApi } from "./api.ts";
import { makeDeclarations } from "./declarations.ts";
import { type Keychain, bunKeychain } from "./keychain.ts";
import { openSecretStore } from "./secret-store.ts";
import { openStore } from "./store.ts";
import { canonical, type Declared, read, settle, textOf } from "./values.ts";

const notKnown = (key: string): Problem => ({
  key,
  path: [],
  message: `${key} is not a known setting`,
});

const isSecret = (key: string): Problem => ({
  key,
  path: [],
  message: `${key} is a secret, not a setting. The person sets it on the Settings page`,
});

const notYours = "pico/settings/read-secret answers only the plugin that owns the key";

const readsKey = Schema.is(Schema.Struct({ key: Schema.String }));

const unchecked = "could not be checked, so it was not saved";

export { type Keychain, keychainOver } from "./keychain.ts";

export const makeSettings = (keychain: Keychain) =>
  Plugin.define(SettingsApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.gen(function* () {
        const data = yield* Paths.data;
        const store = yield* openStore(data);
        const secretStore = yield* openSecretStore(data, keychain);
        const declarations = yield* makeDeclarations;
        // pico/server calls for its clients, so it reads no secret, not even one under its own name.
        const mayRead = (by: string, key: string) =>
          Effect.map(
            declarations.findSecret(key),
            (secret) => secret !== undefined && secret.owner === by && by !== "pico/server",
          );
        // The hook gives callers the Denied code. A handler that runs after it may still rewrite the key,
        // so run decides again with the key it got. A refusal from run reaches callers as Failed, the kernel's code for any error of a handler.
        yield* Hooks.on(
          KernelApi.hooks["action-call"],
          (asked) => {
            const { call, decision } = asked;
            if (call.action !== SettingsApi.actions["read-secret"].name)
              return Effect.succeed(asked);
            const key =
              decision._tag === "Continue" && readsKey(decision.input)
                ? decision.input.key
                : undefined;
            return Effect.map(
              key === undefined ? Effect.succeed(false) : mayRead(call.by, key),
              (may) => (may ? asked : { call, decision: Decision.block(notYours) }),
            );
          },
          { stage: "extend" },
        );
        // What was stored when this start began, which a setting that needs a restart is compared with.
        const atStart = yield* store.all;

        const declaredAt = (key: string) =>
          Effect.flatMap(declarations.find(key), (declared) =>
            declared === undefined
              ? Effect.fail(ActionFailed.failed(notKnown(key).message))
              : Effect.succeed(declared),
          );
        const valuesOf = (declared: ReadonlyArray<Declared>) =>
          Effect.map(store.all, (stored) =>
            declared.map((each) => ({ each, ...read(each, stored.get(each.key)) })),
          );

        const checked = (declared: Declared, value: Schema.Json) =>
          Effect.gen(function* () {
            const asked = yield* Effect.exit(
              Hooks.run(
                SettingsApi.hooks.check,
                { key: declared.key, value, message: null },
                { plugins: [declared.owner] },
              ),
            );
            if (asked._tag === "Failure") {
              yield* Effect.logWarning(`${declared.key} could not be checked`, asked.cause);
              return [{ key: declared.key, path: [], message: unchecked }];
            }
            return asked.value.message === null
              ? []
              : [{ key: declared.key, path: [], message: asked.value.message }];
          });

        const problemsOf = (key: string, value: Schema.Json) =>
          Effect.gen(function* () {
            const declared = yield* declarations.find(key);
            if (declared === undefined) return { problems: [notKnown(key)] };
            const settled = settle(declared.schema, value);
            if (settled.issues !== undefined)
              return { problems: settled.issues.map((issue) => ({ key, ...issue })) };
            return { problems: yield* checked(declared, value), stored: textOf(settled.stored) };
          });

        const snapshot = (keys: ReadonlyArray<string> | null) =>
          Effect.gen(function* () {
            const declared =
              keys === null ? yield* declarations.all : yield* Effect.forEach(keys, declaredAt);
            const values = yield* valuesOf(declared);
            return Object.fromEntries(values.map(({ each, value }) => [each.key, value]));
          });

        return {
          list: {
            run: () =>
              Effect.gen(function* () {
                const values = yield* valuesOf(yield* declarations.all);
                return values.map(({ each, value, invalid }) => ({
                  owner: each.owner,
                  key: each.key,
                  title: each.title,
                  description: each.description,
                  schema: each.jsonSchema,
                  default: each.default,
                  value,
                  needsRestart:
                    each.restart &&
                    canonical(value) !== canonical(read(each, atStart.get(each.key)).value),
                  invalid,
                }));
              }),
          },
          get: {
            run: ({ key }) =>
              Effect.gen(function* () {
                const declared = yield* declaredAt(key);
                return read(declared, (yield* store.all).get(key)).value;
              }),
          },
          watch: {
            run: ({ keys }) => Effect.succeed(Stream.unwrap(store.watched(snapshot(keys)))),
          },
          save: {
            run: ({ set, reset }) =>
              Effect.gen(function* () {
                const asked = [...Object.keys(set), ...reset];
                const secretKeys = new Set(
                  (yield* Effect.forEach(
                    asked,
                    (key) =>
                      Effect.map(declarations.findSecret(key), (found) =>
                        found === undefined ? [] : [key],
                      ),
                    { concurrency: "unbounded" },
                  )).flat(),
                );
                const sets = Object.entries(set).filter(([key]) => !secretKeys.has(key));
                const resets = reset.filter((key) => !secretKeys.has(key));
                const both = resets.filter((key) => Object.hasOwn(set, key));
                const settledSets = yield* Effect.forEach(
                  sets.filter(([key]) => !both.includes(key)),
                  ([key, value]) =>
                    Effect.map(problemsOf(key, value), (each) => ({ key, ...each })),
                  { concurrency: "unbounded" },
                );
                const problems = [
                  ...[...secretKeys].map(isSecret),
                  ...both.map((key): Problem => ({
                    key,
                    path: [],
                    message: `${key} is in both set and reset`,
                  })),
                  ...settledSets.flatMap((each) => each.problems),
                  ...(yield* Effect.forEach(
                    resets.filter((key) => !both.includes(key)),
                    (key) =>
                      Effect.gen(function* () {
                        if ((yield* declarations.find(key)) !== undefined) return [];
                        return [notKnown(key)];
                      }),
                    { concurrency: "unbounded" },
                  )).flat(),
                ];
                if (problems.length > 0) return { _tag: "Refused", problems } as const;
                const stored = new Map<string, string>();
                for (const { key, stored: text } of settledSets)
                  if (text !== undefined) stored.set(key, text);
                yield* store.save(stored, reset);
                return { _tag: "Saved" } as const;
              }),
          },
          secrets: {
            run: () =>
              Effect.gen(function* () {
                const declared = yield* declarations.allSecrets;
                return yield* Effect.forEach(
                  declared,
                  ({ owner, key, title, description }) =>
                    secretStore.read(key).pipe(
                      Effect.match({
                        onFailure: (error) => ({ isSet: null, error }),
                        onSuccess: (value) => ({ isSet: value !== null, error: null }),
                      }),
                      Effect.map((state) => ({ owner, key, title, description, ...state })),
                    ),
                  { concurrency: "unbounded" },
                );
              }),
          },
          "save-secret": {
            run: ({ key, value }) =>
              Effect.gen(function* () {
                if ((yield* declarations.findSecret(key)) === undefined)
                  return yield* ActionFailed.failed(`${key} is not a known secret`);
                if (value !== null && typeof value !== "string")
                  return yield* ActionFailed.failed(
                    "value must be text, or null to remove the secret",
                  );
                if (value === "")
                  return yield* ActionFailed.failed(
                    "value is empty; to remove the secret, give null",
                  );
                yield* Effect.mapError(secretStore.write(key, value), (message) =>
                  ActionFailed.failed(message),
                );
                return {};
              }),
          },
          "read-secret": {
            run: ({ key }, call) =>
              Effect.gen(function* () {
                if (!(yield* mayRead(call.by, key))) return yield* ActionFailed.failed(notYours);
                return yield* Effect.mapError(secretStore.read(key), (message) =>
                  ActionFailed.failed(message),
                );
              }),
          },
        };
      }),
  });

export const settings = makeSettings(bunKeychain);

export default settings;
