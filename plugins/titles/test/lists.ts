import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { transcript } from "@usepico/transcript";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { TitlesApi } from "../src/api.ts";

export type Titles = typeof TitlesApi.actions.list.output.Type;

// The lists of a subscription: next answers the first one that passes check, and seen holds all.
export const subscribed = Effect.gen(function* () {
  const seen: Array<Titles> = [];
  const lists = yield* Queue.unbounded<Titles>();
  yield* (yield* Actions.subscribe(TitlesApi.actions.list, {})).pipe(
    Stream.runForEach((list) => {
      seen.push(list);
      return Queue.offer(lists, list);
    }),
    Effect.forkScoped,
  );
  const next = (wanted: Titles) =>
    Effect.repeat(Queue.take(lists), {
      until: (list) => JSON.stringify(list) === JSON.stringify(wanted),
    });
  return { seen, next };
});

let written = 0;

// An input another plugin writes straight to the transcript, with a key of its own.
export const input = (session: SessionId, data: Schema.Json) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "input", key: `01KDVDNC${String((written += 1)).padStart(18, "0")}`, data }],
  });

export const said = (session: SessionId, text: string, notice?: true) =>
  input(
    session,
    notice === undefined ? { from: "acme/notes", text } : { from: "acme/notes", text, notice },
  );

export const create = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.create, { id: session, cwd: "/tmp/w" });

export const remove = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.delete, { session });

// A door that holds what passes through it from the moment it is shut until it is opened.
export const door = () => {
  let shut: Deferred.Deferred<void> | undefined;
  return {
    shut: Effect.gen(function* () {
      shut = yield* Deferred.make<void>();
    }),
    open: Effect.suspend(() => {
      const held = shut;
      shut = undefined;
      return held === undefined ? Effect.void : Deferred.succeed(held, undefined);
    }),
    pass: <A>(value: A) =>
      Effect.suspend(() =>
        shut === undefined ? Effect.succeed(value) : Effect.as(Deferred.await(shut), value),
      ),
  };
};

// pico/transcript, except that its sessions and tail streams read only while their doors are open, and
// the tail also hands on an entry it has read only while its door is open.
export const delivering = (
  doors: Record<"sessions" | "tail", ReturnType<typeof door>>,
  base: typeof transcript = transcript,
): typeof transcript => ({
  ...base,
  setup: (settings) =>
    Effect.map(base.setup(settings), (handlers) => ({
      ...handlers,
      sessions: {
        run: (request, call) =>
          Effect.map(handlers.sessions.run(request, call), (stream) =>
            Stream.transformPull(stream, (pull) =>
              Effect.succeed(Effect.andThen(doors.sessions.pass(undefined), pull)),
            ),
          ),
      },
      tail: {
        run: (request, call) =>
          Effect.map(handlers.tail.run(request, call), (stream) =>
            Stream.transformPull(stream, (pull) =>
              Effect.succeed(
                Effect.tap(Effect.andThen(doors.tail.pass(undefined), pull), () =>
                  doors.tail.pass(undefined),
                ),
              ),
            ),
          ),
      },
    })),
});
