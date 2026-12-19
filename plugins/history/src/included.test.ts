import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { jobs } from "@usepico/jobs";
import { InputId, LoopApi } from "@usepico/loop/api";
import { rewind } from "@usepico/rewind";
import { sessions } from "@usepico/sessions";
import { Actions } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { fable } from "@usepico/models/testing";
import { callByName, indexed, runsEnded, S1, search, withHistory } from "../test/history.ts";

const extra = [
  ["rewind", rewind],
  ["jobs", jobs],
  ["sessions", sessions],
] as const;

describe("pico/history indexes every session's messages", () => {
  it.effect(
    "finds a user message that pico/rewind rewound, and one in a child session pico/sessions started",
    () =>
      withHistory(
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp", model: fable });
          const sent = yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
            text: "the marmot burrows",
          });
          if (sent._tag !== "Sent") return yield* Effect.die(`send answered ${sent._tag}`);
          yield* runsEnded(S1, 1);
          expect(
            yield* callByName("pico/rewind/to", { session: S1, input: sent.seq }),
          ).toMatchObject({
            _tag: "Rewound",
          });
          const spawned = yield* callByName("pico/sessions/spawn", {
            prompt: "count the otters",
            cwd: "/tmp",
            session: S1,
          });
          expect(spawned).toMatchObject({ _tag: "Spawned" });
          const child = SessionId.make((spawned as { readonly session: string }).session);
          yield* runsEnded(child, 1);
          yield* indexed(S1, sent.seq);
          expect((yield* search({ query: "marmot" })).hits).toEqual([
            expect.objectContaining({
              session: S1,
              seq: sent.seq,
              role: "user",
              from: "acme/notes",
            }),
          ]);
          const otters = yield* search({ query: "otters" });
          expect(otters.hits).toEqual([expect.objectContaining({ session: child, role: "user" })]);
        }),
        { extra },
      ),
  );
});
