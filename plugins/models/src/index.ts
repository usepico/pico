import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Hooks, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "./api.ts";
import type { ModelRef } from "./model.ts";
import { listedOf, sharedText, targetOf } from "./target.ts";

const { input, output, timeout } = ModelsApi.actions.reply;
const encodeInput = Schema.encodeEffect(input);
const decodeOutput = Schema.decodeUnknownEffect(output);

export const models = Plugin.define(ModelsApi, {
  requires: [KernelApi],
  setup: () => {
    const warned = new Set<string>();
    const collected = Effect.gen(function* () {
      const providers = Map.groupBy(
        yield* Hooks.run(ModelsApi.hooks.providers, [], { plugins: "all" }),
        ({ provider }) => provider,
      );
      for (const [name, registered] of providers) {
        if (registered.length === 1 || warned.has(name)) continue;
        warned.add(name);
        yield* Effect.logWarning(sharedText(name, registered));
      }
      return providers;
    });
    const target = (ref: ModelRef) =>
      Effect.gen(function* () {
        const providers = yield* collected;
        return yield* Effect.mapError(
          Effect.fromResult(targetOf(providers.get(ref.provider) ?? [], ref)),
          (refusal) => ActionFailed.failed(refusal),
        );
      });
    return Effect.succeed({
      check: {
        run: ({ model }) => Effect.map(target(model), ({ contextWindow }) => ({ contextWindow })),
      },
      list: {
        run: ({ ready = false }) =>
          Effect.map(collected, (providers) =>
            [...providers.values()].flatMap((registered) => listedOf(registered, ready)),
          ),
      },
      reply: {
        run: (request) =>
          Effect.gen(function* () {
            const { reply } = yield* target(request.model);
            const outcome = yield* Kernel.call(reply, yield* Effect.orDie(encodeInput(request)), {
              timeout,
            });
            if (outcome._tag === "Failure") return yield* ActionFailed.failed(outcome.message);
            return yield* Effect.mapError(decodeOutput(outcome.output), ({ message }) =>
              ActionFailed.failed(
                `${reply} answered an output that does not match the output of pico/models/reply: ${message.replaceAll(/\s*\n\s*/gu, " ")}`,
              ),
            );
          }),
      },
    });
  },
});

export default models;
