import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Actions, Hooks, Plugin, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  create,
  notice,
  noticeIn,
  render,
  rule,
  runsEnded,
  S1,
  send,
  text,
  versionIn,
  withMemory,
  write,
} from "../test/memory.ts";

describe("the memory notice", () => {
  it.effect(
    "ends every request after a write with each key's newest version, labeled by the runs started since, until the key is forgotten; the rule and the memory tools come with every request",
    () =>
      Effect.gen(function* () {
        const requests = yield* withMemory(({ answer }) =>
          Effect.gen(function* () {
            yield* create();
            yield* send("U1");
            const first = yield* answer(
              calling("memory_write", { key: "status/daemon", summary: "daemon on abc" }),
            );
            const afterWrite = yield* answer(text("noted"));
            yield* runsEnded(1);
            yield* send("U2");
            const nextRun = yield* answer(text("ok"));
            yield* runsEnded(2);
            yield* send("U3");
            const twoRunsLater = yield* answer(
              calling("memory_write", { key: "status/daemon", summary: "daemon on def" }),
            );
            const afterRewrite = yield* answer(calling("memory_forget", { key: "status/daemon" }));
            const afterForget = yield* answer(text("done"));
            yield* runsEnded(3);
            return [first, afterWrite, nextRun, twoRunsLater, afterRewrite, afterForget];
          }),
        );
        expect([1, 4, 5].map((at) => versionIn(requests[at]?.messages ?? []))).toStrictEqual([
          1, 2, 3,
        ]);
        expect(requests.map(({ messages }) => noticeIn(messages))).toStrictEqual([
          undefined,
          notice("status/daemon #1 (this run): daemon on abc"),
          notice("status/daemon #1 (1 run ago): daemon on abc"),
          notice("status/daemon #1 (2 runs ago): daemon on abc"),
          notice("status/daemon #2 (this run): daemon on def"),
          undefined,
        ]);
        expect(requests.map(({ system }) => system)).toStrictEqual(requests.map(() => [rule]));
        expect(requests[0]?.tools?.map(({ name }) => name)).toEqual(
          expect.arrayContaining(["memory_write", "memory_forget", "memory_read"]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the version written before a span of entries that an init request handler hides, and the one written in that span while nothing hides it",
    () =>
      Effect.gen(function* () {
        const hidden = yield* Ref.make<{ readonly from: Seq; readonly to: Seq } | undefined>(
          undefined,
        );
        const hiding = Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.map(Ref.get(hidden), (span) =>
              span === undefined
                ? request
                : {
                    ...request,
                    entries: request.entries.filter(({ seq }) => seq < span.from || seq >= span.to),
                  },
            ),
          { stage: "init" },
        );
        const value = yield* withMemory(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* send("U1");
              yield* answer(
                calling("memory_write", { key: "status/daemon", summary: "daemon on abc" }),
              );
              yield* answer(text("noted"));
              yield* runsEnded(1);
              const from = yield* send("U2");
              yield* answer(
                calling("memory_write", { key: "status/daemon", summary: "daemon on def" }),
              );
              yield* answer(text("noted"));
              const ended = yield* runsEnded(2);
              const shown = yield* render();
              const to = ended.at(-1)?.seq ?? from;
              yield* Ref.set(hidden, { from, to: Seq.make(to + 1) });
              const hiddenRender = yield* render();
              yield* send("U3");
              const nextRun = yield* answer(text("ok"));
              return [shown.messages, hiddenRender.messages, nextRun.messages];
            }),
          { handlers: hiding },
        );
        expect(value.map(noticeIn)).toStrictEqual([
          notice("status/daemon #2 (this run): daemon on def"),
          notice("status/daemon #1 (this run): daemon on abc"),
          notice("status/daemon #1 (1 run ago): daemon on abc"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a version whose anchor a filter request handler drops, as one that drops ended runs' replies does",
    () =>
      Effect.gen(function* () {
        // acme/drop sorts before pico/memory, so its filter handler runs first.
        const dropping = Plugin.define(Plugin.api("acme/drop", {}), {
          setup: () =>
            Hooks.on(
              LoopApi.hooks.request,
              (request) =>
                Effect.succeed({
                  ...request,
                  entries: request.entries.filter(({ kind }) => kind !== "model-result"),
                }),
              { stage: "filter" },
            ),
        });
        const value = yield* withMemory(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* send("U1");
              yield* answer(
                calling("memory_write", { key: "status/daemon", summary: "daemon on abc" }),
              );
              return yield* answer(text("noted"));
            }),
          { plugins: [["drop", dropping]] },
        );
        expect(noticeIn(value.messages)).toBe(notice("status/daemon #1 (this run): daemon on abc"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "numbers the notice one past the last entry, so it follows in seq order an entry that an earlier extend handler appended",
    () =>
      Effect.gen(function* () {
        // acme/early sorts before pico/memory, so its extend handler runs first.
        const early = Plugin.define(Plugin.api("acme/early", {}), {
          setup: () =>
            Hooks.on(
              LoopApi.hooks.request,
              (request) =>
                Effect.succeed({
                  ...request,
                  entries: [
                    ...request.entries,
                    {
                      seq: Seq.make((request.entries.at(-1)?.seq ?? -1) + 1),
                      kind: "input",
                      key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
                      data: { from: PluginName.make("acme/early"), notice: true, text: "early" },
                    } satisfies LoopEntry,
                  ],
                }),
              { stage: "extend" },
            ),
        });
        const final = yield* Ref.make<ReadonlyArray<LoopEntry>>([]);
        const spying = Hooks.on(
          LoopApi.hooks.request,
          (request) => Effect.as(Ref.set(final, request.entries), request),
          { stage: "final" },
        );
        const value = yield* withMemory(
          () =>
            Effect.gen(function* () {
              yield* create();
              yield* Actions.call(write, {
                session: S1,
                key: "status/daemon",
                summary: "daemon on abc",
              });
              const { last } = yield* Actions.call(TranscriptApi.actions.read, {
                session: S1,
                limit: 1,
              });
              yield* render();
              return { last, entries: yield* Ref.get(final) };
            }),
          { plugins: [["early", early]], handlers: spying },
        );
        expect(value.entries.slice(-2)).toMatchObject([
          { seq: (value.last ?? 0) + 1, kind: "input", data: { from: "acme/early" } },
          { seq: (value.last ?? 0) + 2, kind: "input", data: { from: "pico/memory" } },
        ]);
      }).pipe(Effect.scoped),
  );
});
