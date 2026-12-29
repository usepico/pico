import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isBuiltinApi } from "@oh-my-pi/pi-ai/api-registry";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { getBundledModels, getBundledProviders } from "@oh-my-pi/pi-catalog/models";
import type { Api, Model } from "@oh-my-pi/pi-catalog/types";
import { startModels, tempDir, user } from "../../test/models.ts";

const catalog = getBundledProviders().flatMap((provider) => getBundledModels(provider));

const firstOfEachApi = (models: ReadonlyArray<Model<Api>>) => [
  ...new Map(models.map((model) => [model.api, model] as const)).values(),
];

const recorded = () => {
  const sent: Array<Headers> = [];
  const fetch = async (_input: string | URL | Request, init?: RequestInit) => {
    sent.push(new Headers(init?.headers));
    return new Response('{"error":{"message":"refused"}}', { status: 400 });
  };
  return { sent, fetch: Object.assign(fetch, { preconnect: () => {} }) };
};

// What pi-ai answers or throws for one call, as text.
const piAiCall = (model: Model<Api>, fetch: ReturnType<typeof recorded>["fetch"]) =>
  Effect.promise(async () => {
    try {
      const result = await streamSimple(
        model,
        { messages: [{ role: "user", content: "Hi.", timestamp: 0 }] },
        { apiKey: "stored-key-1", fetch },
      ).result();
      return result.errorMessage ?? "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

describe("the models pico/pi-providers does not support", () => {
  it.effect.each([
    [
      "cursor/claude-4-sonnet",
      "pi-ai reaches Cursor over its own HTTP/2 connection, which pico/pi-providers cannot watch, so one call could send more than one request",
    ],
    [
      "gitlab-duo-agent/claude_sonnet_4_6_vertex",
      "pi-ai reaches GitLab Duo over its own WebSocket, which pico/pi-providers cannot watch, so one call could send more than one request",
    ],
    [
      "antigravity-cli/claude-opus-5-5",
      "pi-ai downloads and runs the Antigravity CLI, which writes into its own directory",
    ],
    ["openai/text-embedding-3-large", "pi-ai has no chat request for api openai-embeddings"],
    [
      "google-vertex/claude-fable-5@default",
      "pi-ai signs its requests with Google application default credentials, not with a login from omp's agent.db",
    ],
  ] as const)("refuse %s, naming why", ([name, why]) =>
    Effect.gen(function* () {
      const models = yield* startModels({ authFile: `${yield* tempDir}/missing/agent.db` });
      const [provider = "", ...model] = name.split("/");
      const ref = { provider, model: model.join("/") };
      expect(
        yield* Effect.flip(models.piReply({ model: ref, messages: [user("Hi.")] })),
      ).toMatchObject({
        reason: { _tag: "Failed", message: `pico/pi-providers does not support ${name}: ${why}` },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are told from one pi-catalog lacks, which pico/pi-providers/reply refuses by name",
    () =>
      Effect.gen(function* () {
        const models = yield* startModels({ authFile: `${yield* tempDir}/missing/agent.db` });
        for (const [provider, model] of [
          ["openai", "gpt-0"],
          ["nope", "xx"],
        ] as const)
          expect(
            yield* Effect.flip(
              models.piReply({ model: { provider, model }, messages: [user("Hi.")] }),
            ),
          ).toMatchObject({ message: `the model catalog has no ${provider}/${model}` });
      }).pipe(Effect.scoped),
  );

  it.effect("are the ones pi-ai has no chat request for", () =>
    Effect.gen(function* () {
      const unserved = firstOfEachApi(catalog.filter((model) => !isBuiltinApi(model.api)));
      expect(unserved.length).toBeGreaterThan(0);
      for (const model of unserved) {
        const { sent, fetch } = recorded();
        expect(yield* piAiCall(model, fetch)).toContain(
          `Unhandled API in mapOptionsForApi: ${model.api}`,
        );
        expect(sent).toEqual([]);
      }
    }),
  );

  it.effect(
    "include google-vertex's other apis, which pi-ai signs with Google's credentials, not the key it is given",
    () =>
      Effect.gen(function* () {
        const before = Bun.env.GOOGLE_CLOUD_ACCESS_TOKEN;
        Bun.env.GOOGLE_CLOUD_ACCESS_TOKEN = "adc-token-1";
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (before === undefined) delete Bun.env.GOOGLE_CLOUD_ACCESS_TOKEN;
            else Bun.env.GOOGLE_CLOUD_ACCESS_TOKEN = before;
          }),
        );
        const ambient = catalog.filter(
          (model) => model.provider === "google-vertex" && model.api !== "google-vertex",
        );
        expect(new Set(ambient.map((model) => model.api))).toEqual(
          new Set(["anthropic-messages", "openai-completions"]),
        );
        for (const model of ambient) {
          const { sent, fetch } = recorded();
          yield* piAiCall(model, fetch);
          expect(sent.map((headers) => headers.get("authorization"))).toEqual([
            "Bearer adc-token-1",
          ]);
        }
      }).pipe(Effect.scoped),
  );
});
