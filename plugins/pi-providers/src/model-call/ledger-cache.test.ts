import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fold } from "@usepico/fold";
import { withKernel } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { images } from "@usepico/images";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { models } from "@usepico/models";
import type { ModelRef } from "@usepico/models/api";
import { piProvidersPlugin } from "@usepico/pi-providers";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { SessionId } from "@usepico/transcript/api";
import { type Answer, fakeModel, redirectTo, reply } from "../../test/fake-model.ts";
import { authFile, copilotKey, tempDir } from "../../test/models.ts";

const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

const opus: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };

const ledgerCall = (at: number): Answer =>
  reply([
    {
      type: "call",
      id: `call_${at}`,
      name: "ledger_write",
      input: { key: `k${at}`, summary: `entry ${at}` },
    },
  ]);

const said = reply([{ type: "text", text: "ok" }]);

type Wire = ReadonlyArray<{ readonly role: string; readonly content: unknown }>;

const wireOf = (body: unknown): Wire => {
  if (typeof body !== "object" || body === null || !("messages" in body))
    throw new Error("the body has no messages");
  return body.messages as Wire;
};

const text = (value: unknown) => JSON.stringify(value);
const marked = (message: Wire[number] | undefined) => text(message).includes("cache_control");
const markers = (body: unknown) => text(body).split("cache_control").length - 1;
const withoutMarks = (messages: Wire) =>
  text(messages).replaceAll(/,"cache_control":\{[^}]*\}/g, "");

// Runs `users` runs of one user message each, the last one with `calls` ledger_write calls, through the
// real loop, fold and pico/pi-providers against a stand-in Anthropic server, and answers the bodies of the last
// run's requests.
const lastRun = (users: number, calls: number, noLedger = false) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, { "github-copilot": copilotKey });
    yield* seedSettings(`${dir}/settings`, { "pico/pi-providers/authFile": file });
    const answers: Array<Answer> = [];
    const first = noLedger ? said : ledgerCall(0);
    for (let at = 1; at <= users; at++) {
      if (at === 1) answers.push(first);
      if (at === users) for (let call = 1; call <= calls; call++) answers.push(ledgerCall(call));
      answers.push(said);
    }
    fake.answer(answers);
    yield* withKernel(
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
        yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: opus });
        for (let at = 1; at <= users; at++) {
          yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: InputId.make(`01KDVDNAZ9GMVY4WD7SY5W${String(at).padStart(4, "0")}`),
            text: `question ${at}`,
          });
          yield* until(S1, runEnds(at));
        }
      }),
      { dir },
    );
    const seen = fake.seen.map(({ body }) => body);
    return seen.slice(seen.length - (calls + 1));
  }).pipe(Effect.scoped);

describe("the ledger notice in a Claude request", () => {
  it.effect.each([14, 15, 30])(
    "stays at the end without a breakpoint, and the newest tool result keeps its, with %i user messages",
    (users) =>
      Effect.gen(function* () {
        const bodies = yield* lastRun(users, 3);
        for (const body of bodies.slice(1)) {
          const wire = wireOf(body);
          const last = wire.length - 1;
          expect(text(wire[last])).toContain("[from pico/fold]");
          expect(text(wire[last])).toContain("entry 0");
          expect(marked(wire[last])).toBe(false);
          expect(text(wire[last - 1])).toContain("tool_result");
          expect(marked(wire[last - 1])).toBe(true);
          expect(markers(body)).toBeLessThanOrEqual(4);
        }
        if (users >= 15) {
          const wire = wireOf(bodies[1]);
          const checkpoint = wire.findIndex((message) =>
            text(message).includes(`question ${users - (users % 15)}"`),
          );
          expect(marked(wire[checkpoint])).toBe(true);
        }
      }),
  );

  it.effect(
    "lets the next request read everything up to the newest tool result from the cache",
    () =>
      Effect.gen(function* () {
        const [, first, second] = yield* lastRun(15, 3);
        const before = wireOf(first);
        const after = wireOf(second);
        const upTo = before.length - 1;
        expect(withoutMarks(after.slice(0, upTo))).toBe(withoutMarks(before.slice(0, upTo)));
        expect(marked(after[after.length - 2])).toBe(true);
      }),
  );

  it.effect("sends no notice and a breakpoint on the newest message without a ledger entry", () =>
    Effect.gen(function* () {
      const bodies = yield* lastRun(15, 0, true);
      const wire = wireOf(bodies[0]);
      expect(text(wire)).not.toContain("[from pico/fold]");
      expect(marked(wire[wire.length - 1])).toBe(true);
    }),
  );
});
