import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import { sessions } from "@usepico/sessions";
import { SessionsApi } from "@usepico/sessions/api";
import { fable } from "@usepico/models/testing";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  assign,
  notesPlugin,
  profileOf,
  S1,
  S2,
  S3,
  tempDir,
  withKernel,
} from "../test/profiles.ts";

const defined = [{ name: "reader", allow: ["acme/notes/read"] }];
const kit = [notesPlugin, jobs, sessions];

const spawn = (parent: typeof S1, id?: typeof S1) =>
  Actions.call(SessionsApi.actions.spawn, {
    prompt: "Say ok",
    cwd: "/tmp",
    session: parent,
    ...(id === undefined ? {} : { id }),
  });

const makeParent = (session: typeof S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp", model: fable });

const sessionsListed = Effect.map(Actions.call(TranscriptApi.actions.list, {}), (all) =>
  all.map(({ id }) => id),
);

describe("a child session started through pico/sessions", () => {
  it.effect(
    "gets its parent's profile when it has none, and gets none from a parent without one, and its model sees only the tools the profile allows",
    () =>
      Effect.gen(function* () {
        const { result, requests } = yield* withKernel(
          yield* tempDir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            yield* makeParent(S2);
            const inherited = yield* spawn(S1);
            const plain = yield* spawn(S2);
            if (inherited._tag !== "Spawned" || plain._tag !== "Spawned")
              return yield* Effect.die("no child");
            return {
              inherited: yield* profileOf(inherited.session),
              plain: yield* profileOf(plain.session),
              id: inherited.session,
            };
          }),
        );
        expect(result.inherited).toBe("reader");
        expect(result.plain).toBeNull();
        const childRequest = requests.find(({ session }) => session === result.id);
        expect(childRequest?.tools.map(({ name }) => name)).toStrictEqual(["notes_read"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the profile assigned to the child's id before it was made", () =>
    Effect.gen(function* () {
      const { result } = yield* withKernel(
        yield* tempDir,
        [],
        [...defined, { name: "other", allow: [] }],
        kit,
        Effect.gen(function* () {
          yield* makeParent(S1);
          yield* assign(S1, "reader");
          yield* assign(S3, "other");
          yield* spawn(S1, S3);
          return yield* profileOf(S3);
        }),
      );
      expect(result).toBe("other");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gets the name of its parent's profile also when no plugin defines it now, and so has no tools like its parent",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
          }),
        );
        const { result } = yield* withKernel(
          dir,
          [],
          [],
          kit,
          Effect.gen(function* () {
            const spawned = yield* spawn(S1);
            return spawned._tag === "Spawned" ? yield* profileOf(spawned.session) : spawned._tag;
          }),
        );
        expect(result).toBe("reader");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is never made when the profile store refuses the write: the caller is told, no session, no input and no model request exist, and it stays so after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* makeParent(S1);
            yield* assign(S1, "reader");
            const database = new Database(`${dir}/profiles/profiles.db`);
            database.run(
              "CREATE TRIGGER full BEFORE INSERT ON assignments BEGIN SELECT RAISE(ABORT, 'disk full'); END",
            );
            database.close();
            const message = yield* spawn(S1, S3).pipe(
              Effect.as(""),
              Effect.catchTag("ActionFailed", (failed) => Effect.succeed(failed.message)),
            );
            return { message, sessions: yield* sessionsListed };
          }),
        );
        expect(first.result.message).toContain("pico/profiles");
        expect(first.result.sessions).toStrictEqual([S1]);
        expect(first.requests.filter(({ session }) => session === S3)).toStrictEqual([]);
        const again = yield* withKernel(
          dir,
          [],
          defined,
          kit,
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            return {
              sessions: yield* sessionsListed,
              parent: yield* Actions.call(SessionsApi.actions.parent, { session: S3 }),
              profile: yield* profileOf(S3),
            };
          }),
        );
        expect(again.result).toStrictEqual({ sessions: [S1], parent: null, profile: null });
        expect(again.requests.filter(({ session }) => session === S3)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
