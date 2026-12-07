import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { streamSimple } from "@oh-my-pi/pi-ai/stream";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import type { ModelRef } from "@pico/plugin-api";
import {
  authFile,
  contextOf,
  copilotKey,
  session,
  startModels,
  tempDir,
  userText,
} from "../test/plugin-host.ts";

const setEnv = (name: string, value: string | undefined) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env[name];
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env[name];
        else Bun.env[name] = before;
      }),
  );

interface Sent {
  readonly url: string;
  readonly headersKind: string;
  readonly init: Record<string, unknown>;
}

// pi-ai's Cowork transport hands a request bound for a proxy, or not sent over HTTPS, to the
// global fetch, as the other transports do.
const recordedFetch = Effect.acquireRelease(
  Effect.sync(() => {
    const before = globalThis.fetch;
    const sent: Sent[] = [];
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const { headers, body: _body, signal: _signal, ...rest } = init ?? {};
        sent.push({
          url: input instanceof Request ? input.url : input.toString(),
          headersKind: headers instanceof Headers ? "Headers" : typeof headers,
          init: { ...rest, headers: Object.fromEntries(new Headers(headers)) },
        });
        return Response.json(
          { error: { type: "not_found_error", message: "no such model" } },
          { status: 404 },
        );
      },
      { preconnect: before.preconnect },
    );
    return { before, sent };
  }),
  ({ before }) =>
    Effect.sync(() => {
      globalThis.fetch = before;
    }),
);

const extraCa = "-----BEGIN CERTIFICATE-----\\nMIIBfake\\n-----END CERTIFICATE-----";
const proxy = "http://127.0.0.1:9";

const cases: ReadonlyArray<{
  readonly name: string;
  readonly model: ModelRef;
  readonly key: string;
  readonly baseUrl?: string;
  readonly proxy?: string;
  readonly ca?: string;
}> = [
  {
    name: "a Copilot model",
    model: { provider: "github-copilot", model: "claude-opus-5.5" },
    key: copilotKey,
  },
  {
    name: "a Copilot model behind a proxy, with an extra CA",
    model: { provider: "github-copilot", model: "gpt-6-luna" },
    key: copilotKey,
    proxy,
    ca: extraCa,
  },
  {
    name: "a direct Anthropic model behind a proxy, with an extra CA",
    model: { provider: "anthropic", model: "claude-fable-5" },
    key: "stored-key-1",
    baseUrl: "https://egress-check.invalid",
    proxy,
    ca: extraCa,
  },
  {
    name: "a direct Anthropic model over plain HTTP",
    model: { provider: "anthropic", model: "claude-fable-5" },
    key: "stored-key-1",
    baseUrl: "http://egress-check.invalid",
  },
];

// pico/models builds pi-ai's transport itself, without the request recording; a pi-ai upgrade that
// changes what its own transport sends shows here.
describe("pico/models' transport", () => {
  for (const each of cases)
    it.effect(`sends what pi-ai's own transport sends, for ${each.name}`, () =>
      Effect.gen(function* () {
        yield* setEnv("PI_REQ_DEBUG", undefined);
        for (const name of ["NO_PROXY", "no_proxy", "PI_PROXY", "ALL_PROXY", "all_proxy"])
          yield* setEnv(name, undefined);
        for (const name of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"])
          yield* setEnv(name, each.proxy);
        yield* setEnv("NODE_EXTRA_CA_CERTS", each.ca);
        yield* setEnv("ANTHROPIC_BASE_URL", each.baseUrl);
        const file = yield* authFile(yield* tempDir, { [each.model.provider]: each.key });
        const models = yield* startModels({
          authFile: file,
          roles: { main: "github-copilot/claude-opus-5.5" },
        });
        const { sent } = yield* recordedFetch;
        const context = contextOf(each.model, [userText(1, "Hi.")]);
        expect(yield* models.call(context)).toMatchObject({ _tag: "Error" });
        yield* Effect.promise(() =>
          streamSimple(
            getBundledModel(each.model.provider, each.model.model),
            {
              systemPrompt: ["You are a test."],
              messages: [{ role: "user", content: [{ type: "text", text: "Hi." }], timestamp: 0 }],
              tools: [],
            },
            {
              apiKey: each.key,
              sessionId: session,
              loopGuard: { enabled: false },
              acceptEmptyResponse: true,
            },
          ).result(),
        );
        expect(sent).toHaveLength(2);
        expect(sent[0]).toEqual(sent[1]);
        expect(sent[0]?.init["proxy"]).toBe(
          each.model.provider === "anthropic" ? each.proxy : undefined,
        );
        const withCa = { tls: { ca: expect.arrayContaining([extraCa.replaceAll("\\n", "\n")]) } };
        if (each.ca === undefined) expect(sent[0]?.init).not.toMatchObject(withCa);
        else expect(sent[0]?.init).toMatchObject(withCa);
      }).pipe(Effect.scoped),
    );
});
