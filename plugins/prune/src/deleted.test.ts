import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { create, fable, isDirectory, S1, withSession, writeText } from "../test/prune.ts";

describe("a deleted session", () => {
  it.effect("has its directory under pico/prune's data removed, INDEX.md with it", () =>
    Effect.gen(function* () {
      const { value } = yield* withSession(({ data, index }) =>
        Effect.gen(function* () {
          yield* writeText(index, "- notes\n");
          yield* writeText(`${data}/kept/INDEX.md`, "- other\n");
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          return {
            deleted: deleted._tag,
            gone: !(yield* isDirectory(`${data}/${S1}`)),
            kept: yield* isDirectory(`${data}/kept`),
          };
        }),
      );
      expect(value).toStrictEqual({ deleted: "Deleted", gone: true, kept: true });
    }).pipe(Effect.scoped),
  );
});
