import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Stream from "effect/Stream";
import { Actions } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, inputId, S1, S2, S9 } from "./chat.ts";

const { create, session, send, read, tail } = TranscriptApi.actions;
const remove = TranscriptApi.actions.delete;
const short = (text: string) => text.replace(/01KDVDNA[0-9A-Z]{18}/gu, (id) => `…${id.slice(-4)}`);

type Callable = (typeof TranscriptApi.actions)[Exclude<keyof typeof TranscriptApi.actions, "tail">];

const call = <D extends Callable>(action: D, input: D["input"]["Type"]) =>
  Effect.gen(function* () {
    const output = yield* Actions.call(action, input);
    yield* Console.log(
      short(`${action.name} ${Formatter.format(input)}\n  → ${Formatter.format(output)}`),
    );
    return output;
  });

const first = Effect.gen(function* () {
  yield* call(create, { id: S1, cwd: "/tmp/w" });
  yield* call(create, { id: S1, cwd: "/tmp/w" });
  yield* call(session, { session: S1 });
  yield* call(session, { session: S9 });
  yield* call(send, { session: S1, id: inputId(1), text: "打印机打印不了" });
  yield* call(send, { session: S1, id: inputId(1), text: "打印机打印不了" });
  yield* call(send, { session: S9, id: inputId(2), text: "hello" });
  const entries = yield* Actions.subscribe(tail, {});
  yield* Console.log("pico/transcript/tail {}\n  → subscribed");
  yield* call(send, { session: S1, id: inputId(3), text: "It says offline" });
  const last = yield* call(send, {
    session: S1,
    id: inputId(4),
    text: "Restarted it, still offline",
  });
  yield* call(create, { id: S2, cwd: "/tmp/other" });
  yield* call(send, { session: S2, id: inputId(5), text: "a draft to delete" });
  for (const item of yield* Stream.runCollect(Stream.take(entries, 3)))
    yield* Console.log(short(`tail delivered ${Formatter.format(item)}`));
  yield* call(read, { session: S1 });
  yield* call(read, { session: S1, order: "desc", limit: 2 });
  if (last._tag === "Sent")
    yield* call(read, { session: S1, before: last.seq, order: "desc", limit: 1 });
  yield* call(remove, { session: S2 });
  yield* call(remove, { session: S2 });
  yield* call(read, { session: S2 });
});

const second = Effect.gen(function* () {
  yield* call(session, { session: S1 });
  yield* call(session, { session: S2 });
  yield* call(read, { session: S1, order: "desc", limit: 1 });
  yield* call(send, { session: S1, id: inputId(6), text: "Back after a restart" });
});

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = `${yield* fs.makeTempDirectoryScoped()}/transcript`;
  yield* fs.makeDirectory(dir);
  yield* Console.log(`# kernel 1 on ${dir}`);
  yield* asChat(dir, first);
  yield* Console.log(`\n# kernel 1 stopped; kernel 2 on the same dir`);
  yield* asChat(dir, second);
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

await Effect.runPromise(main);
