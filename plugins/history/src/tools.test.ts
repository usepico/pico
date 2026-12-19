import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  indexed,
  runsEnded,
  S1,
  S2,
  said,
  send,
  user,
  withHistory,
  writeAt,
} from "../test/history.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "Asia/Shanghai");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const at = "2026-12-18T09:14:00+08:00";

const Described = Schema.Struct({
  properties: Schema.Record(
    Schema.String,
    Schema.Struct({ description: Schema.optionalKey(Schema.String) }),
  ),
});

const tool = (name: string, input: { readonly [key: string]: Schema.Json }) =>
  Actions.call(ToolsApi.actions.run, { session: S1, cwd: "/tmp", name, input });

describe("pico/history's tools", () => {
  it.effect(
    "history_search and history_read are deferred tools of the history group that describe their defaults and filters, and the model fills no session into history_search",
    () =>
      withHistory(
        Effect.gen(function* () {
          const found = yield* Actions.call(ToolsApi.actions.search, {
            session: S1,
            cwd: "/tmp",
            query: "history",
          });
          const byName = new Map(found.map((each) => [each.name, each.input]));
          expect([...byName.keys()].toSorted()).toEqual(["history_read", "history_search"]);
          expect(Object.keys(byName.get("history_search")?.["properties"] ?? {})).not.toContain(
            "session",
          );
          expect(Object.keys(byName.get("history_read")?.["properties"] ?? {})).toContain(
            "session",
          );
          const described = { from: "string", since: "string", until: "string", limit: "string" };
          for (const each of found) {
            const { properties } = yield* Effect.orDie(
              Schema.decodeUnknownEffect(Described)(each.input),
            );
            const kinds = Object.fromEntries(
              Object.keys(described).map((field) => [field, typeof properties[field]?.description]),
            );
            expect([each.name, kinds]).toEqual([each.name, described]);
          }
          const read = yield* Effect.orDie(
            Schema.decodeUnknownEffect(Described)(byName.get("history_read")),
          );
          expect(typeof read.properties["window"]?.description).toBe("string");
          yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp", model: fable });
          const rendered = yield* Actions.call(LoopApi.actions.render, { session: S1 });
          if ("_tag" in rendered) return yield* Effect.die("render answered NoSession");
          expect(rendered.tools.map(({ name }) => name)).toEqual(["tool_search", "tool_run"]);
          expect(rendered.system.join("\n")).toContain(
            "- history (history_read, history_search): Search and read what users and the assistant wrote in every session.",
          );
        }),
      ),
  );

  it.effect(
    "history_search shows each match's session, seq, local time, role, sender and snippet, and marks the matches of the session that calls it",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          yield* create(S2);
          const [mine] = yield* writeAt(S1, [[at, user("where does the osprey nest")]]);
          const [other] = yield* writeAt(S2, [[at, said("The osprey nests on the old pier.")]]);
          yield* indexed(S2, other);
          const output = yield* tool("history_search", { query: "osprey", order: "newest" });
          expect((output as { readonly text: string }).text).toBe(
            [
              "Matches 1-2 of 2, newest first. history_read {session, around: seq} shows a match in its conversation.",
              "",
              `${S2} #${other} 2026-12-18 09:14 assistant`,
              "The osprey nests on the old pier.",
              "",
              `${S1} #${mine} 2026-12-18 09:14 user from pico/server (this session)`,
              "where does the osprey nest",
            ].join("\n"),
          );
          expect(output).toMatchObject({
            hits: [
              { session: S2, seq: other, at: "2026-12-18T09:14:00.000+08:00", role: "assistant" },
              {
                session: S1,
                seq: mine,
                at: "2026-12-18T09:14:00.000+08:00",
                role: "user",
                from: "pico/server",
              },
            ],
            more: false,
          });
        }),
      ),
  );

  it.effect(
    "history_read shows the first 2000 characters of a message and says how many more there are, and its output keeps the whole text",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const long = `${"a".repeat(1999)}😀${"b".repeat(500)}`;
          const [question, answer] = yield* writeAt(S1, [
            [at, user("show me the whole log")],
            [at, said(long)],
          ]);
          yield* indexed(S1, answer);
          const output = yield* tool("history_read", { session: S1, order: "asc" });
          expect(output).toEqual({
            messages: [
              {
                seq: question,
                at: "2026-12-18T09:14:00.000+08:00",
                role: "user",
                from: "pico/server",
                text: "show me the whole log",
              },
              { seq: answer, at: "2026-12-18T09:14:00.000+08:00", role: "assistant", text: long },
            ],
            more: false,
            text: [
              "2 messages, oldest first.",
              "",
              `#${question} 2026-12-18 09:14 user from pico/server`,
              "show me the whole log",
              "",
              `#${answer} 2026-12-18 09:14 assistant`,
              `${"a".repeat(1999)}`,
              "[502 more characters not shown]",
            ].join("\n"),
          });
        }),
      ),
  );

  it.effect(
    "a model that calls history_search and history_read through pico/loop reads their text, and the transcript keeps their output without it",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp", model: fable });
          yield* create(S2);
          const [mine] = yield* writeAt(S1, [[at, user("where does the osprey nest")]]);
          const [other] = yield* writeAt(S2, [[at, said("The osprey nests on the old pier.")]]);
          yield* indexed(S2, other);
          // \u0072 is r: the message that asks for the call must not hold the word it searches.
          yield* send(S1, 1, 'tool_run history_search {"query":"osp\\u0072ey","order":"newest"}');
          yield* runsEnded(S1, 1);
          yield* send(
            S1,
            2,
            `tool_run history_read {"session":"${S2}","around":${other},"window":0}`,
          );
          yield* runsEnded(S1, 2);
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
            session: S1,
            where: { _tag: "In", field: "kind", values: ["tool-result"] },
          });
          const shownAt = "2026-12-18T09:14:00.000+08:00";
          expect(entries.map(({ data }) => data)).toEqual([
            {
              call: "call-1",
              failed: false,
              action: "pico/history/search",
              text: [
                "Matches 1-2 of 2, newest first. history_read {session, around: seq} shows a match in its conversation.",
                "",
                `${S2} #${other} 2026-12-18 09:14 assistant`,
                "The osprey nests on the old pier.",
                "",
                `${S1} #${mine} 2026-12-18 09:14 user from pico/server (this session)`,
                "where does the osprey nest",
              ].join("\n"),
              output: {
                hits: [
                  {
                    session: S2,
                    seq: other,
                    at: shownAt,
                    role: "assistant",
                    snippet: "The osprey nests on the old pier.",
                    matches: [[4, 10]],
                  },
                  {
                    session: S1,
                    seq: mine,
                    at: shownAt,
                    role: "user",
                    from: "pico/server",
                    snippet: "where does the osprey nest",
                    matches: [[15, 21]],
                  },
                ],
                more: false,
                total: 2,
              },
            },
            {
              call: "call-1",
              failed: false,
              action: "pico/history/read",
              text: [
                `1 message around #${other}.`,
                "",
                `#${other} 2026-12-18 09:14 assistant`,
                "The osprey nests on the old pier.",
              ].join("\n"),
              output: {
                messages: [
                  {
                    seq: other,
                    at: shownAt,
                    role: "assistant",
                    text: "The osprey nests on the old pier.",
                  },
                ],
                more: false,
              },
            },
          ]);
        }),
      ),
  );
});
