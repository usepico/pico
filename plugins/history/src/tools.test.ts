import { afterAll, beforeAll, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { withoutStartedAt } from "@usepico/loop/testing";
import { fable } from "@usepico/models/testing";
import { ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  create,
  indexed,
  read,
  runsEnded,
  S1,
  S2,
  said,
  send,
  user,
  withHistory,
  write,
  writeAt,
} from "../test/history.ts";

beforeAll(() => {
  vi.stubEnv("TZ", "Asia/Shanghai");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const at = "2026-12-18T01:14:05Z";

const Described = Schema.Struct({
  properties: Schema.Record(
    Schema.String,
    Schema.Struct({ description: Schema.optionalKey(Schema.String) }),
  ),
});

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
    "a model that calls history_search and history_read through pico/loop reads each match's session, seq, local time, role and sender with its own marked, and messages cut at 2000 characters, and the transcript keeps their output whole",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp", model: fable });
          yield* create(S2);
          const long = `${"a".repeat(1999)}\u{10FFFD}${"b".repeat(500)}`;
          const [mine] = yield* writeAt(S1, [[at, user("where does the osprey nest")]]);
          const [question, other, cut] = yield* writeAt(S2, [
            [at, user("show me the whole log")],
            [at, said("The osprey nests on the old pier.")],
            [at, said(long)],
          ]);
          yield* indexed(S2, cut);
          // \u0072 is r: the message that asks for the call must not hold the word it searches.
          yield* send(S1, 1, 'tool_run history_search {"query":"osp\\u0072ey","order":"newest"}');
          yield* runsEnded(S1, 1);
          yield* send(
            S1,
            2,
            `tool_run history_read {"session":"${S2}","around":${other},"window":1}`,
          );
          yield* runsEnded(S1, 2);
          const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
            session: S1,
            where: { _tag: "In", field: "kind", values: ["tool-result"] },
          });
          const shownAt = "2026-12-18T09:14:05.000+08:00";
          expect(entries.map(({ data }) => withoutStartedAt(data))).toEqual([
            {
              call: "call-1",
              failed: false,
              action: "pico/history/search",
              text: [
                "Matches 1-2 of 2, newest first. history_read {session, around: seq} shows a match in its conversation.",
                "",
                `${S2} #${other} 2026-12-18T09:14:05+08:00 assistant`,
                "The osprey nests on the old pier.",
                "",
                `${S1} #${mine} 2026-12-18T09:14:05+08:00 user from pico/server (this session)`,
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
                `3 messages around #${other}.`,
                "",
                `#${question} 2026-12-18T09:14:05+08:00 user from pico/server`,
                "show me the whole log",
                "",
                `#${other} 2026-12-18T09:14:05+08:00 assistant`,
                "The osprey nests on the old pier.",
                "",
                `#${cut} 2026-12-18T09:14:05+08:00 assistant`,
                "a".repeat(1999),
                "[502 more characters not shown]",
              ].join("\n"),
              output: {
                messages: [
                  {
                    seq: question,
                    at: shownAt,
                    role: "user",
                    from: "pico/server",
                    text: "show me the whole log",
                  },
                  {
                    seq: other,
                    at: shownAt,
                    role: "assistant",
                    text: "The osprey nests on the old pier.",
                  },
                  { seq: cut, at: shownAt, role: "assistant", text: long },
                ],
                more: false,
              },
            },
          ]);
          const [, , , edge] = yield* write(S2, [
            user("a".repeat(2000)),
            user("a".repeat(2001)),
            user(`${"a".repeat(1999)}\u{10000}`),
            user(`${"a".repeat(1998)}\u{10000}a`),
          ]);
          yield* indexed(S2, edge);
          const { text } = yield* read({ session: S2, after: cut });
          expect(text.split("\n\n").map((shown) => shown.split("\n").slice(1))).toEqual([
            [],
            ["a".repeat(2000)],
            ["a".repeat(2000), "[1 more characters not shown]"],
            ["a".repeat(1999), "[2 more characters not shown]"],
            [`${"a".repeat(1998)}\u{10000}`, "[1 more characters not shown]"],
          ]);
        }),
      ),
  );
});
