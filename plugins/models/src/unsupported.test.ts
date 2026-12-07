import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isBuiltinApi } from "@oh-my-pi/pi-ai/api-registry";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { getBundledModels, getBundledProviders } from "@oh-my-pi/pi-catalog/models";
import type { Api, Model } from "@oh-my-pi/pi-catalog/types";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Models } from "@pico/plugin-models/api";
import { startModels, tempDir } from "../test/plugin-host.ts";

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

// pi-ai writes the requests a provider refused with 400, and its logs, under ~/.omp; pico/models'
// setup points those writes elsewhere for the rest of the process, as it does in the daemon.
const piFilesKeptOut = Effect.flatMap(tempDir, (dir) =>
  startModels({ authFile: `${dir}/agent.db`, roles: { main: "github-copilot/claude-opus-5.5" } }),
);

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

describe("the models pico/models does not support", () => {
  it.effect.each([
    [
      "cursor/claude-4-sonnet",
      "pi-ai reaches Cursor over its own HTTP/2 connection, which pico/models cannot watch, so one call could send more than one request",
    ],
    [
      "gitlab-duo-agent/claude_sonnet_4_6_vertex",
      "pi-ai reaches GitLab Duo over its own WebSocket, which pico/models cannot watch, so one call could send more than one request",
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
      const decoded = yield* Effect.result(
        Schema.decodeUnknownEffect(Models.actions.select.input)({ model: name }),
      );
      expect(Result.isFailure(decoded) && decoded.failure.message).toContain(
        `pico/models does not support ${name}: ${why}`,
      );
    }),
  );

  it.effect("are the ones pi-ai has no chat request for", () =>
    Effect.gen(function* () {
      yield* piFilesKeptOut;
      const unserved = firstOfEachApi(catalog.filter((model) => !isBuiltinApi(model.api)));
      expect(unserved.length).toBeGreaterThan(0);
      for (const model of unserved) {
        const { sent, fetch } = recorded();
        expect(yield* piAiCall(model, fetch)).toContain(
          `Unhandled API in mapOptionsForApi: ${model.api}`,
        );
        expect(sent).toEqual([]);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "include google-vertex's other apis, which pi-ai signs with Google's credentials, not the key it is given",
    () =>
      Effect.gen(function* () {
        yield* piFilesKeptOut;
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
