import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  calling,
  create,
  inShanghai,
  rule,
  runsEnded,
  send,
  text,
  withLedger,
} from "../test/ledger.ts";
import { assistant, rule as endedRunsRule, result, said, user } from "../test/prune.ts";

inShanghai();

describe("pico/fold", () => {
  it.effect(
    "drops the ledger_write call of an ended run from the next run's request, which keeps the run's input and last reply and ends with a notice of the entry that call wrote",
    () =>
      Effect.gen(function* () {
        const request = yield* withLedger(({ answer }) =>
          Effect.gen(function* () {
            yield* create();
            yield* send("U1");
            yield* answer(
              calling("ledger_write", { key: "status/daemon", summary: "daemon on abc" }),
            );
            yield* answer(text("noted"));
            yield* runsEnded(1);
            yield* send("U2");
            return yield* answer(text("ok"));
          }),
        );
        expect(request.messages).toStrictEqual([user("U1"), said("noted"), user("U2")]);
        expect(request.tail).toStrictEqual([
          "[from pico/fold]\n<ledger>\nstatus/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc\n</ledger>",
        ]);
        expect(request.system).toStrictEqual([endedRunsRule, rule]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the ledger_write call of an ended run and its result in the next run's request when another plugin removes the ended-runs rule from its system parts",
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
                  system: request.system.filter(({ text }) => text !== endedRunsRule),
                }),
              { stage: "filter" },
            ),
        });
        const request = yield* withLedger(
          ({ answer }) =>
            Effect.gen(function* () {
              yield* create();
              yield* send("U1");
              yield* answer(
                calling("ledger_write", { key: "status/daemon", summary: "daemon on abc" }),
              );
              yield* answer(text("noted"));
              yield* runsEnded(1);
              yield* send("U2");
              return yield* answer(text("ok"));
            }),
          { plugins: [["drop", dropping]] },
        );
        expect(request.messages).toStrictEqual([
          user("U1"),
          assistant([
            {
              type: "call",
              id: ToolCallId.make("call_ledger_write"),
              name: ToolName.make("ledger_write"),
              input: { key: "status/daemon", summary: "daemon on abc" },
            },
          ]),
          result("call_ledger_write", false, '{"version":1}'),
          said("noted"),
          user("U2"),
        ]);
        expect(request.tail).toStrictEqual([
          "[from pico/fold]\n<ledger>\nstatus/daemon #1 (1970-01-01T08:00:00+08:00): daemon on abc\n</ledger>",
        ]);
        expect(request.system).toStrictEqual([rule]);
      }).pipe(Effect.scoped),
  );
});
