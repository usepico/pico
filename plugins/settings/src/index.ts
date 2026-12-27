import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { type Problem, SettingsApi } from "./api.ts";
import { makeDeclarations } from "./declarations.ts";
import { openStore } from "./store.ts";
import { canonical, type Declared, read, settle, textOf } from "./values.ts";

const notKnown = (key: string): Problem => ({
  key,
  path: [],
  message: `${key} is not a known setting`,
});

const unchecked = "could not be checked, so it was not saved";

export const settings = Plugin.define(SettingsApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const declarations = yield* makeDeclarations;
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
              const sets = Object.entries(set);
              const both = reset.filter((key) => Object.hasOwn(set, key));
              const settledSets = yield* Effect.forEach(
                sets.filter(([key]) => !both.includes(key)),
                ([key, value]) => Effect.map(problemsOf(key, value), (each) => ({ key, ...each })),
                { concurrency: "unbounded" },
              );
              const problems = [
                ...both.map((key): Problem => ({
                  key,
                  path: [],
                  message: `${key} is in both set and reset`,
                })),
                ...settledSets.flatMap((each) => each.problems),
                ...(yield* Effect.forEach(
                  reset.filter((key) => !both.includes(key)),
                  (key) =>
                    Effect.map(declarations.find(key), (declared) =>
                      declared === undefined ? [notKnown(key)] : [],
                    ),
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
      };
    }),
});

export default settings;
