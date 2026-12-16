import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { said, toolNamesIn } from "../test/fake-anthropic.ts";
import {
  appending,
  assign,
  dataDir,
  kitPlugin,
  notesPlugin,
  profileOf,
  S1,
  S2,
  shellPlugin,
  turn,
  withKernel,
} from "../test/profiles.ts";

const settings = {
  profiles: { worker: { deny: ["acme/shell/*"] }, reviewer: { allow: ["acme/notes/read"] } },
};

describe("assign and of", () => {
  it.effect(
    "assign answers ProfileNotFound with the names defined now for a name none has, and keeps the profile the session had",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* dataDir,
          [],
          settings,
          [kitPlugin(appending({ name: "acme/ro", allow: [] }))],
          Effect.gen(function* () {
            const unknown = yield* assign(S1, "nope");
            const none = yield* profileOf(S1);
            yield* assign(S2, "worker");
            return { unknown, none, kept: yield* assign(S2, "nope"), had: yield* profileOf(S2) };
          }),
        );
        expect(result).toStrictEqual({
          unknown: {
            _tag: "ProfileNotFound",
            profile: "nope",
            known: ["acme/ro", "reviewer", "worker"],
          },
          none: null,
          kept: {
            _tag: "ProfileNotFound",
            profile: "nope",
            known: ["acme/ro", "reviewer", "worker"],
          },
          had: "worker",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a later assign replaces the session's profile, and the profile it answers and the tools it filters survive a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* dataDir;
        const first = yield* withKernel(
          dir,
          [],
          settings,
          [],
          Effect.gen(function* () {
            yield* assign(S1, "worker");
            yield* assign(S1, "reviewer");
            return yield* profileOf(S1);
          }),
        );
        expect(first.result).toBe("reviewer");
        const { result, bodies } = yield* withKernel(
          dir,
          [[said("好")]],
          settings,
          [notesPlugin, shellPlugin().definition],
          Effect.andThen(turn(S1, 1), profileOf(S1)),
        );
        expect(result).toBe("reviewer");
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read"]);
      }).pipe(Effect.scoped),
  );
});
