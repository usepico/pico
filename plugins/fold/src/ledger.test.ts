import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { compaction } from "@usepico/compaction";
import { completion } from "@usepico/completion";
import { Actions, Hooks, Plugin, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { calls } from "@usepico/models/testing";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  calling,
  create,
  inShanghai,
  notice,
  noticeIn,
  render,
  rule,
  runsEnded,
  S1,
  send,
  text,
  versionIn,
  withLedger,
  write,
} from "../test/ledger.ts";
import { rule as endedRunsRule } from "../test/prune.ts";

inShanghai();

// Writes an acme-hidden entry to S1 and answers its seq.
const writeHidden = Effect.gen(function* () {
  yield* Actions.call(TranscriptApi.actions.write, {
    session: S1,
    entries: [{ kind: "acme-hidden", data: {} }],
  });
  const { last } = yield* Actions.call(TranscriptApi.actions.read, { session: S1, limit: 1 });
  return last ?? -1;
});

const holdsNotice = (value: unknown) => JSON.stringify(value).includes("<ledger>");

describe("the ledger notice", () => {
  it.effect(
    "ends every request after a write with each key's newest version, with the time it was written, until the key is invalidated; the rule and the ledger tools come with every request",
    () =>
      Effect.gen(function* () {
        const requests = yield* withLedger(({ answer }) =>
          Effect.gen(function* () {
            yield* create();
            yield* send("U1");
            const first = yield* answer(
              calling("ledger_write", { key: "status/daemon", summary: "daemon on abc" }),
            );
            const afterWrite = yield* answer(text("noted"));
            yield* runsEnded(1);
            yield* send("U2");
            const nextRun = yield* answer(text("ok"));
            yield* runsEnded(2);
            yield* send("U3");
            const twoRunsLater = yield* answer(
              calling("ledger_write", { key: "status/daemon", summary: "daemon on def" }),
            );
            const afterRewrite = yield* answer(
              calling("ledger_invalidate", { key: "status/daemon" }),
            );
            const afterInvalidate = yield* answer(text("done"));
            yield* runsEnded(3);
            return [first, afterWrite, nextRun, twoRunsLater, afterRewrite, afterInvalidate];
          }),
        );
        expect([1, 4, 5].map((at) => versionIn(requests[at]?.messages ?? []))).toStrictEqual([
          1, 2, 3,
        ]);
        expect(requests.map(noticeIn)).toStrictEqual([
          undefined,
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
          notice("status/daemon #2 (1970-01-01T08:00:00+08:00): daemon on def"),
          undefined,
        ]);
        expect(requests.map(({ system }) => system)).toStrictEqual(
          requests.map(() => [endedRunsRule, rule]),
        );
        expect(
          requests.map(({ tools }) => tools?.map(({ name }) => name).toSorted()),
        ).toStrictEqual(
          requests.map(() => ["ledger_invalidate", "ledger_read", "ledger_search", "ledger_write"]),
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
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* send("U1");
              yield* answer(
                calling("ledger_write", { key: "status/daemon", summary: "daemon on abc" }),
              );
              yield* answer(text("noted"));
              yield* runsEnded(1);
              const from = yield* send("U2");
              yield* answer(
                calling("ledger_write", { key: "status/daemon", summary: "daemon on def" }),
              );
              yield* answer(text("noted"));
              const ended = yield* runsEnded(2);
              const shown = yield* render();
              const to = ended.at(-1)?.seq ?? from;
              yield* Ref.set(hidden, { from, to: Seq.make(to + 1) });
              const hiddenRender = yield* render();
              yield* send("U3");
              const nextRun = yield* answer(text("ok"));
              return [shown, hiddenRender, nextRun];
            }),
          { handlers: hiding },
        );
        expect(value.map(noticeIn)).toStrictEqual([
          notice("status/daemon #2 (1970-01-01T08:00:00+08:00): daemon on def"),
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows a version whose anchor a filter request handler drops, as one that drops ended runs' replies does",
    () =>
      Effect.gen(function* () {
        // acme/drop sorts before pico/fold, so its filter handler runs first.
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
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* send("U1");
              yield* answer(
                calling("ledger_write", { key: "status/daemon", summary: "daemon on abc" }),
              );
              return yield* answer(text("noted"));
            }),
          { plugins: [["drop", dropping]] },
        );
        expect(noticeIn(value)).toBe(
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is a tail part, not an entry: no handler of a later stage sees it as one, and the transcript holds none",
    () =>
      Effect.gen(function* () {
        const hiding = Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.succeed({
              ...request,
              entries: request.entries.filter(({ kind }) => kind !== "acme-hidden"),
            }),
          { stage: "init" },
        );
        const final = yield* Ref.make<ReadonlyArray<LoopEntry>>([]);
        const spying = Hooks.on(
          LoopApi.hooks.request,
          (request) => Effect.as(Ref.set(final, request.entries), request),
          { stage: "final" },
        );
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* Actions.call(write, {
                session: S1,
                key: "status/daemon",
                summary: "daemon on abc",
              });
              yield* writeHidden;
              yield* send("U1");
              const request = yield* answer(text("ok"));
              yield* runsEnded(1);
              const { entries } = yield* Actions.call(TranscriptApi.actions.read, { session: S1 });
              return { request, seen: yield* Ref.get(final), stored: entries };
            }),
          { handlers: Effect.andThen(hiding, spying) },
        );
        expect(noticeIn(value.request)).toBe(
          notice("status/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc"),
        );
        expect(holdsNotice(value.seen)).toBe(false);
        expect(holdsNotice(value.stored)).toBe(false);
      }).pipe(Effect.scoped),
  );
});

// acme/early sorts before pico/fold, so its extend handler runs first. Its init handler hides the
// session's acme-hidden entries, and its extend handler appends an input at the seq at picks.
const early = (at: (request: typeof LoopApi.hooks.request.value.Type) => number) =>
  Plugin.define(Plugin.api("acme/early", {}), {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.succeed({
              ...request,
              entries: request.entries.filter(({ kind }) => kind !== "acme-hidden"),
            }),
          { stage: "init" },
        );
        yield* Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.succeed({
              ...request,
              entries: [
                ...request.entries,
                {
                  seq: Seq.make(at(request)),
                  kind: "input",
                  key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
                  data: { from: PluginName.make("acme/early"), notice: true, text: "unrelated" },
                } satisfies LoopEntry,
              ],
            }),
          { stage: "extend" },
        );
      }),
  });

// Writes "old visible" under x, an acme-hidden entry, then "new hidden" under x, whose anchor is
// the acme-hidden entry, and renders.
const hiddenAnchor = (at: (request: typeof LoopApi.hooks.request.value.Type) => number) =>
  withLedger(
    () =>
      Effect.gen(function* () {
        yield* create();
        yield* Actions.call(write, { session: S1, key: "x", summary: "old visible" });
        const hidden = yield* writeHidden;
        yield* Actions.call(write, { session: S1, key: "x", summary: "new hidden" });
        const rendered = yield* Effect.result(
          Actions.call(LoopApi.actions.render, { session: S1 }),
        );
        return { hidden, rendered };
      }),
    { plugins: [["early", early(at)]] },
  );

describe("a version whose anchor an init request handler hides", () => {
  it.effect(
    "stays hidden when an extend handler adds an entry at the anchor's seq: the request fails naming that seq",
    () =>
      Effect.gen(function* () {
        const { hidden, rendered } = yield* hiddenAnchor(
          (request) => (request.entries.at(-1)?.seq ?? 0) + 1,
        );
        if (rendered._tag === "Success") return expect.fail("it rendered");
        expect(rendered.failure.message).toBe(
          `the request hook added an entry of kind input at seq ${hidden}, at or below the session's newest seq ${hidden}; an added entry needs a seq above ${hidden}`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays hidden when an extend handler adds an entry above the session's newest seq, and the older version shows after that entry",
    () =>
      Effect.gen(function* () {
        const { rendered } = yield* hiddenAnchor((request) => request.last + 1);
        if (rendered._tag === "Failure" || !("messages" in rendered.success))
          return expect.fail("it did not render");
        const { messages, tail } = rendered.success;
        expect(messages).toContainEqual({
          role: "user",
          parts: [{ type: "text", text: "[from acme/early]\nunrelated" }],
        });
        expect(noticeIn({ tail })).toBe(notice("x #1 (1970-01-01T08:00:00+08:00): old visible"));
      }).pipe(Effect.scoped),
  );
});

describe("the ledger notice while a tool call of the run executes", () => {
  it.effect(
    "ends the render and the next model request, without the version written during the call in the render",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const sleeping = Hooks.on(
          LoopApi.hooks["tool-call"],
          (value) =>
            value.call.name === "sleep"
              ? Effect.gen(function* () {
                  yield* Deferred.succeed(started, undefined);
                  yield* Deferred.await(release);
                  return { ...value, result: { failed: false, text: "slept" } };
                })
              : Effect.succeed(value),
          { stage: "init" },
        );
        const value = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* Actions.call(write, { session: S1, key: "a", summary: "before the run" });
              yield* send("U1");
              yield* answer(calls("sleep", {}, "call_sleep"));
              yield* Deferred.await(started);
              yield* Actions.call(write, { session: S1, key: "b", summary: "during the call" });
              const rendered = yield* render();
              yield* Deferred.succeed(release, undefined);
              const next = yield* answer(text("ok"));
              yield* runsEnded(1);
              return { rendered, next };
            }),
          { handlers: sleeping },
        );
        expect(value.rendered.messages.at(0)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: "U1" }],
        });
        expect(noticeIn(value.rendered)).toBe(
          notice("a #1 (1970-01-01T08:00:00+08:00): before the run"),
        );
        expect(noticeIn(value.next)).toBe(
          notice(
            "b #2 (1970-01-01T08:00:00+08:00): during the call",
            "a #1 (1970-01-01T08:00:00+08:00): before the run",
          ),
        );
      }).pipe(Effect.scoped),
  );
});

describe("the ledger notice beside pico/compaction", () => {
  it.effect("ends a request whose older messages a compaction summary replaced", () =>
    Effect.gen(function* () {
      const value = yield* withLedger(
        ({ answer }) =>
          Effect.gen(function* () {
            yield* create();
            yield* send("U1");
            yield* answer(text("R1"));
            const ended = yield* runsEnded(1);
            yield* Actions.call(write, { session: S1, key: "x", summary: "daemon on abc" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                {
                  kind: "compaction",
                  data: {
                    upTo: ended.at(-1)?.seq ?? 0,
                    summary: "The user said U1.",
                  },
                },
              ],
            });
            return yield* render();
          }),
        {
          plugins: [
            ["completion", completion],
            ["compaction", compaction],
          ],
        },
      );
      expect(value.messages).toHaveLength(1);
      expect(value.messages[0]).toStrictEqual({
        role: "user",
        parts: [
          {
            type: "text",
            text: expect.stringContaining("<summary>\nThe user said U1.\n</summary>"),
          },
        ],
      });
      expect(noticeIn(value)).toBe(notice("x #1 (1970-01-01T08:00:00+08:00): daemon on abc"));
    }).pipe(Effect.scoped),
  );
});
