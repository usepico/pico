// Runs pico/unread on a real kernel with the real pico/transcript and pico/loop, and pico/models
// scripted, beside a test plugin that calls their actions.
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { Actions, Hooks, type Uses } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll } from "@usepico/loop/testing";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { fable, replyWith } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { Seq, SessionId } from "@usepico/transcript/api";
import { unread } from "@usepico/unread";
import { UnreadApi } from "@usepico/unread/api";

export { tempDir } from "@usepico/kernel/testing";
export { readAll, runEnds, until } from "@usepico/loop/testing";
export { answer, fable, nextRequest, reply, scriptedModels, text } from "@usepico/models/testing";

type Models = Pick<Kernel.Enabled, "definition" | "settings">;

export interface Options {
  readonly dir?: string;
  readonly on?: boolean;
  readonly transcript?: typeof transcript;
  readonly more?: Effect.Effect<void, never, Hooks | Uses<string>>;
}

// Runs script on a kernel with pico/transcript, models, pico/loop and, unless on is false,
// pico/unread, in dir or a temp directory, once every plugin is up.
export const asUnread = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  withKernel(
    [
      ["transcript", options.transcript ?? transcript],
      ["models", models.definition, models.settings],
      ["loop", loop],
      ...(options.on === false ? [] : [["unread", unread] as const]),
    ],
    script,
    {
      ...(options.dir === undefined ? {} : { dir: options.dir }),
      ...(options.more === undefined ? {} : { handlers: options.more }),
    },
  );

export type Marked = typeof UnreadApi.actions.list.output.Type;

// A client subscribed to list: row waits until its newest list holds a row of session whose fields
// match wanted, and none until it holds no row of session.
export const client = Effect.gen(function* () {
  let latest: Marked | undefined;
  let count = 0;
  const lists = yield* Queue.unbounded<Marked>();
  yield* (yield* Actions.subscribe(UnreadApi.actions.list, {})).pipe(
    Stream.runForEach((list) => {
      latest = list;
      count += 1;
      return Queue.offer(lists, list);
    }),
    Effect.forkScoped,
  );
  const rowOf = (session: Marked[number]["session"]) =>
    latest?.find((each) => each.session === session);
  const row = (session: Marked[number]["session"], wanted: Partial<Marked[number]>) =>
    Effect.gen(function* () {
      for (;;) {
        const found = rowOf(session);
        if (
          found !== undefined &&
          Object.entries(wanted).every(([key, value]) => found[key as keyof typeof found] === value)
        )
          return found;
        yield* Queue.take(lists);
      }
    });
  const none = (session: Marked[number]["session"]) =>
    Effect.gen(function* () {
      while (latest === undefined || rowOf(session) !== undefined) yield* Queue.take(lists);
    });
  return { row, none, rowOf, count: () => count };
});

// A tool named asker that asks the user, and a reply that calls it.
export const asker = Hooks.on(
  LoopApi.hooks["tool-call"],
  (value) =>
    Effect.gen(function* () {
      yield* Actions.call(LoopApi.actions["wait-for-user"], { session: value.session });
      return { ...value, result: { failed: false, text: "Asked." } };
    }),
  { stage: "extend" },
);

export const asking = replyWith([
  { type: "call", id: ToolCallId.make("c1"), name: ToolName.make("asker"), input: {} },
]);

// The first list of a subscription to list, which holds every session that has a mark.
export const firstList = Effect.scoped(
  Effect.flatMap(Actions.subscribe(UnreadApi.actions.list, {}), (lists) =>
    Effect.flatMap(Stream.runHead(lists), (head) => Effect.orDie(Effect.fromOption(head))),
  ),
);

// The seq of the session's newest run-end.
export const endOf = (session: SessionId) =>
  Effect.map(readAll(session), (entries) =>
    Seq.make(entries.findLast(({ kind }) => kind === "run-end")?.seq ?? 0),
  );

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

// Creates S1 and sends it I1, which starts a run.
export const started = Effect.gen(function* () {
  yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
  yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text: "打印机打印不了" });
});
