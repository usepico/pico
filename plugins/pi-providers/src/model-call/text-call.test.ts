import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { fold } from "@usepico/fold";
import { withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, toolResults, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import type { ModelRef } from "@usepico/models/api";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { fakeModel, redirectTo, stream } from "../../test/fake-model.ts";
import { authFile, tempDir } from "../../test/models.ts";

const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const deepseek: ModelRef = { provider: "deepseek", model: "deepseek-v4-flash" };

const written =
  '<｜DSML｜tool_calls><｜DSML｜invoke name="ledger_write"><｜DSML｜parameter name="key" string="true">k1</｜DSML｜parameter><｜DSML｜parameter name="summary" string="true">entry 1</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜tool_calls>';

const chunk = (delta: object, finish: string | null) =>
  `data: ${JSON.stringify({ id: "fake", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }], ...(finish === null ? {} : { usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } }) })}\n\n`;

const sse = (...chunks: ReadonlyArray<string>) => stream(`${chunks.join("")}data: [DONE]\n\n`);

const completion = (text: string) =>
  sse(chunk({ role: "assistant", content: text }, null), chunk({}, "stop"));

const structuredCall = () =>
  sse(
    chunk(
      {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: "ledger_write", arguments: '{"key":"k1","summary":"entry 1"}' },
          },
        ],
      },
      null,
    ),
    chunk({}, "tool_calls"),
  );

const askedTwice = (first: () => Response) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, { deepseek: "sk-invented-0123456789" });
    yield* seedSettings(`${dir}/settings`, { "pico/pi-providers/authFile": file });
    fake.answer([first, () => completion("ok")]);
    const entries = yield* withKernel(
      [
        ["transcript", transcript],
        ["images", images],
        ["settings", settings],
        ["models", models],
        ["pi-providers", piProvidersPlugin({ fetch: redirectTo(fake.url) })],
        ["loop", loop],
        ["tools", tools],
        ["fold", fold],
      ],
      Effect.gen(function* () {
        yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: deepseek });
        yield* Actions.call(LoopApi.actions.send, {
          session: S1,
          id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
          text: "note it",
        });
        return yield* until(S1, runEnds(1));
      }),
      { dir },
    );
    return { results: toolResults(entries), next: fake.seen.map(({ body }) => body)[1] };
  }).pipe(Effect.scoped);

const argumentsOf = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ __parseError: Schema.optionalKey(Schema.String) })),
);

interface Wire {
  readonly messages: ReadonlyArray<{
    readonly role: string;
    readonly content?: string;
    readonly tool_calls?: ReadonlyArray<{ readonly function: { readonly arguments: string } }>;
  }>;
}

describe("a tool call a DeepSeek model writes as text", () => {
  it.effect(
    "is not run as the tool it spells, and the next request tells the model that nothing ran",
    () =>
      Effect.gen(function* () {
        const { results, next } = yield* askedTwice(() => completion(written));
        expect(results).toMatchObject([{ failed: true, action: "pico/fold/write" }]);
        const { messages } = next as Wire;
        const call = messages.find(({ tool_calls }) => tool_calls !== undefined);
        const args = argumentsOf(call?.tool_calls?.[0]?.function.arguments ?? "{}");
        expect(args.__parseError).toMatch(/^Nothing ran: this tool call was written as text/u);
        expect(messages.at(-1)).toMatchObject({ role: "tool" });
      }),
  );

  it.effect("runs when the model makes it through the tool-calling interface", () =>
    Effect.gen(function* () {
      const { results } = yield* askedTwice(structuredCall);
      expect(results).toMatchObject([{ failed: false, action: "pico/fold/write" }]);
    }),
  );
});
