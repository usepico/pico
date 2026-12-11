import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Stream from "effect/Stream";
import { Actions } from "@pico/kernel-api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asChat, S1, S2 } from "./chat.ts";

const { create, list, read, write, tail } = TranscriptApi.actions;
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

const runMarks = { _tag: "In", field: "kind", values: ["run-start", "run-end"] } as const;
const opening = [
  { kind: "input", key: "I1", data: { text: "打印机打印不了" } },
  { kind: "run-start", data: {} },
] as const;

const first = Effect.gen(function* () {
  yield* call(create, { id: S1, cwd: "/tmp/w" });
  const entries = yield* Actions.subscribe(tail, {});
  yield* Console.log("pico/transcript/tail {}\n  → subscribed");
  const { last } = yield* call(read, { session: S1, where: runMarks, order: "desc", limit: 1 });
  yield* call(write, { session: S1, entries: opening, expect: { last } });
  yield* call(write, { session: S1, entries: opening, expect: { last } });
  const now = yield* call(read, { session: S1, where: runMarks, order: "desc", limit: 1 });
  yield* call(write, {
    session: S1,
    entries: [{ kind: "run-end", data: { end: "Done" } }],
    expect: { last },
  });
  yield* call(write, {
    session: S1,
    entries: [{ kind: "run-end", data: { end: "Done" } }],
    expect: { last: now.last },
  });
  for (const item of yield* Stream.runCollect(Stream.take(entries, 3)))
    yield* Console.log(short(`tail delivered ${Formatter.format(item)}`));
  yield* call(create, { id: S2, cwd: "/tmp/other" });
  yield* call(list, {});
  yield* call(remove, { session: S2 });
  yield* call(list, {});
});

const second = Effect.gen(function* () {
  yield* call(list, {});
  const { last } = yield* call(read, { session: S1 });
  yield* call(write, { session: S1, entries: opening, expect: { last } });
  yield* call(write, {
    session: S1,
    entries: [
      { kind: "input", key: "I2", data: { text: "Back after a restart" } },
      { kind: "run-start", data: {} },
    ],
    expect: { last },
  });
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
