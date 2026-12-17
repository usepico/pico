import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { assign, dataDir, profileOf, S1, S2, withKernel } from "../test/profiles.ts";

const settings = { profiles: { worker: { deny: ["acme/shell/*"] } } };

describe("a deleted session", () => {
  it.effect("loses its profile across a restart, and other sessions keep theirs", () =>
    Effect.gen(function* () {
      const dir = yield* dataDir;
      const { result: deleted } = yield* withKernel(
        dir,
        [],
        settings,
        [],
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.create, {
            id: S1,
            cwd: "/tmp/w",
            model: { provider: "anthropic", model: "claude-fable-5" },
          });
          yield* assign(S1, "worker");
          yield* assign(S2, "worker");
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          return { s1: yield* profileOf(S1), s2: yield* profileOf(S2) };
        }),
      );
      const { result: restarted } = yield* withKernel(
        dir,
        [],
        settings,
        [],
        Effect.all({ s1: profileOf(S1), s2: profileOf(S2) }),
      );
      expect({ deleted, restarted }).toStrictEqual({
        deleted: { s1: null, s2: "worker" },
        restarted: { s1: null, s2: "worker" },
      });
    }).pipe(Effect.scoped),
  );
});
