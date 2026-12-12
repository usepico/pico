import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { CatalogModelName } from "@pico/plugin-models-next/api";

const decoded = (text: string) =>
  Effect.map(Effect.result(Schema.decodeUnknownEffect(CatalogModelName)(text)), (result) =>
    Result.isSuccess(result) ? result.success : result.failure.message,
  );

describe("CatalogModelName", () => {
  it.effect("decodes provider/model and provider/model#effort of a catalog model", () =>
    Effect.gen(function* () {
      expect(yield* decoded("openai/gpt-5#high")).toEqual({
        provider: "openai",
        model: "gpt-5",
        effort: "high",
      });
      expect(yield* decoded("openai/gpt-5")).toEqual({ provider: "openai", model: "gpt-5" });
      expect(yield* decoded("openrouter/aion-labs/aion-2.0")).toEqual({
        provider: "openrouter",
        model: "aion-labs/aion-2.0",
      });
    }),
  );

  it.effect(
    "refuses a role, a model the catalog lacks, an unsupported model and an effort the model does not list, naming why",
    () =>
      Effect.gen(function* () {
        expect(yield* decoded("main")).toBe(
          "main is not a model; write it as <provider>/<model> or <provider>/<model>#<effort>",
        );
        expect(yield* decoded("nope/xx")).toBe("the model catalog has no provider nope");
        expect(yield* decoded("openai/gpt-0")).toBe("the model catalog has no openai/gpt-0");
        expect(yield* decoded("openai/text-embedding-3-large")).toBe(
          "pico/models does not support openai/text-embedding-3-large: pi-ai has no chat request for api openai-embeddings",
        );
        expect(yield* decoded("openai/gpt-5#ultra")).toBe(
          "effort ultra is not supported by openai/gpt-5; supported efforts: minimal, low, medium, high",
        );
      }),
  );

  it.effect("encodes a model back to its text", () =>
    Effect.gen(function* () {
      expect(
        yield* Schema.encodeEffect(CatalogModelName)({
          provider: "openai",
          model: "gpt-5",
          effort: "high",
        }),
      ).toBe("openai/gpt-5#high");
      expect(
        yield* Schema.encodeEffect(CatalogModelName)({ provider: "openai", model: "gpt-5" }),
      ).toBe("openai/gpt-5");
    }),
  );
});
