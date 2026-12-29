import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Effect from "effect/Effect";
import { aside } from "@usepico/aside";
import { AsideApi } from "@usepico/aside/api";
import { compaction } from "@usepico/compaction";
import { CompactionApi } from "@usepico/compaction/api";
import { completion } from "@usepico/completion";
import { fileMention } from "@usepico/files-tools/api";
import { fold } from "@usepico/fold";
import { FoldApi } from "@usepico/fold/api";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { rewind } from "@usepico/rewind";
import { RewindApi } from "@usepico/rewind/api";
import { writeMention } from "./marker.ts";
import {
  S1,
  createSession,
  rendered,
  say,
  tempDir,
  userTexts,
  withKernel,
} from "../test/mentions.ts";

vi.setConfig({ testTimeout: 60_000 });

const login = writeMention({
  label: "login.ts",
  type: fileMention,
  id: "/Users/me/harbor/src/login.ts",
});
const stored = `Fix ${login}`;
const expanded = `Fix @login.ts\n\n<mention name="@login.ts" type="${fileMention}">\n/Users/me/harbor/src/login.ts\n</mention>`;

const plugins = [completion, compaction, fold, aside, rewind];

const places = Effect.gen(function* () {
  const dir = yield* tempDir;
  return { dir, paths: { data: `${dir}/data`, user: `${dir}/user`, homedir: `${dir}/home` } };
});

describe("with pico/compaction, pico/fold, pico/aside and pico/rewind on", () => {
  it.effect(
    "the summary request and an aside see the expanded text, and pico/fold keeps the message",
    () =>
      Effect.gen(function* () {
        const { dir, paths } = yield* places;
        const { result, bodies } = yield* withKernel(
          paths,
          plugins,
          Effect.gen(function* () {
            yield* createSession(dir);
            yield* say(1, stored);
            yield* say(2, "second");
            yield* Actions.call(FoldApi.actions.write, {
              session: S1,
              key: "note",
              summary: "a note",
            });
            const afterFold = yield* rendered;
            const asked = yield* Actions.call(AsideApi.actions.ask, {
              session: S1,
              question: "why?",
            });
            const compacted = yield* Actions.call(CompactionApi.actions.compact, { session: S1 });
            return { afterFold, asked, compacted };
          }),
        );
        expect(result.afterFold[0]).toBe(expanded);
        expect(result.asked._tag).toBe("Answered");
        expect(result.compacted._tag).toBe("Compacted");
        const sent = bodies.map((body) => userTexts(body).join("\n"));
        expect(sent).toHaveLength(4);
        for (const text of sent.slice(0, 4)) {
          expect(text).toContain(expanded);
          expect(text).not.toContain("mention:pico");
        }
      }),
  );

  it.effect("a rewound message is left out of the request, so it is not expanded", () =>
    Effect.gen(function* () {
      const { dir, paths } = yield* places;
      const { result, bodies } = yield* withKernel(
        paths,
        plugins,
        Effect.gen(function* () {
          yield* createSession(dir);
          yield* say(1, "first");
          const sent = yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WW777"),
            text: stored,
          });
          if (sent._tag !== "Sent") return yield* Effect.die("the input was not sent");
          yield* until(S1, runEnds(2));
          const before = yield* rendered;
          yield* Actions.call(RewindApi.actions.to, { session: S1, input: sent.seq });
          return { before, after: yield* rendered };
        }),
      );
      expect(result.before).toContain(expanded);
      expect(result.after).toStrictEqual(["first"]);
      expect(userTexts(bodies[1])).toContain(expanded);
    }),
  );
});
