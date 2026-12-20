import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  create,
  indexed,
  reply,
  said,
  S1,
  search,
  seqsOf,
  toolResult,
  user,
  withHistory,
  write,
} from "../test/history.ts";

describe("pico/history indexes what users and the assistant wrote", () => {
  it.effect(
    "finds a word in a user input, and not in a tool result, tool call arguments, thinking, a notice, an input it cannot read, a failed reply or an entry of another kind",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* create(S1);
          const seqs = yield* write(S1, [
            toolResult("zebrafish in a tool result"),
            reply([
              { type: "thinking", text: "zebrafish in thinking" },
              {
                type: "call",
                id: ToolCallId.make("c1"),
                name: ToolName.make("lookup"),
                input: { q: "zebrafish in arguments" },
              },
            ]),
            user("zebrafish in a notice", "acme/jobs", true),
            { kind: "input", data: { text: "zebrafish without a sender" } },
            {
              kind: "model-result",
              data: {
                _tag: "Error",
                model: { provider: "anthropic", model: "claude-fable-5" },
                error: { _tag: "Rejected", message: "zebrafish in an error" },
                seen: 0,
              },
            },
            { kind: "aquarium", data: { text: "zebrafish in an entry of another kind" } },
            { kind: "aquarium", data: said("zebrafish in a reply of another kind").data },
            user("the zebrafish swims", "acme/notes"),
          ]);
          const found = seqs[7];
          yield* indexed(S1, found);
          expect(seqsOf(yield* search({ query: "zebrafish" }))).toEqual([found]);
        }),
      ),
  );
});
