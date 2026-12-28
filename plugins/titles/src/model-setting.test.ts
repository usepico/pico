import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { asTitles, scriptedModels } from "../test/titles.ts";

const save = (model: unknown) =>
  Actions.call(SettingsApi.actions.save, {
    set: { "pico/titles/model": model as never },
    reset: [],
  });

it.effect(
  "refuses a model that pico/models does not know, with its reason, and saves one it knows",
  () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const { definition } = models;
      const strict = {
        definition: {
          ...definition,
          setup: () =>
            Effect.map(definition.setup(), (handlers) => ({
              ...handlers,
              check: {
                run: ({ model }: { readonly model: { readonly model: string } }) =>
                  model.model === "nope"
                    ? Effect.fail(ActionFailed.failed("acme has no model nope"))
                    : Effect.succeed({ contextWindow: null }),
              },
            })),
        },
      };
      yield* asTitles(
        strict,
        Effect.gen(function* () {
          expect(yield* save({ provider: "acme", model: "nope" })).toStrictEqual({
            _tag: "Refused",
            problems: [{ key: "pico/titles/model", path: [], message: "acme has no model nope" }],
          });
          expect(yield* save({ provider: "acme", model: "small", effort: "low" })).toStrictEqual({
            _tag: "Saved",
          });
          expect(yield* save(null)).toStrictEqual({ _tag: "Saved" });
          expect(yield* save("small")).toMatchObject({ _tag: "Refused" });
        }),
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "lists its schema with the model as the named type pico/models/ModelRef beside null, as the Settings page matches it",
  () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          const rows = yield* Actions.call(SettingsApi.actions.list, {});
          const row = rows.find(({ key }) => key === "pico/titles/model");
          expect(row?.schema).toMatchObject({
            anyOf: [{ $ref: "#/$defs/pico~1models~1ModelRef" }, { type: "null" }],
            $defs: { "pico/models/ModelRef": { type: "object", required: ["provider", "model"] } },
          });
        }),
      );
    }).pipe(Effect.scoped),
);
