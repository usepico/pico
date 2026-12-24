import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { s1, s1Entries } from "@usepico/conversation-ui/testing";
import { type Entry, Seq } from "@usepico/transcript/api";
import {
  makePico,
  model,
  note,
  openWindow,
  quiet,
  s2,
  until,
  withSessions,
} from "../../../test/entries.ts";

const started = Effect.gen(function* () {
  const pico = yield* makePico;
  const server = yield* pico.start;
  yield* withSessions(pico, s1);
  return { pico, server, file: `${yield* tempDir}/device.db` };
});

const dataOf = (seen: ReadonlyArray<Entry | null>) => seen.map((entry) => entry?.data ?? null);

describe("the newest entry of one kind in a session", () => {
  it.effect(
    "comes whole, and again only when the session gets another of that kind, while a conversation shows the session",
    () =>
      Effect.gen(function* () {
        const { pico, file } = yield* started;
        const window = yield* openWindow(pico, file);
        const one = yield* window.read(window.entries.of(s1));
        yield* until("S1", () => one.seen.length > 0);
        const newest = yield* window.read(window.entries.latest(s1, "model"));
        yield* until("A", () => newest.seen.length > 0);
        expect(newest.seen).toStrictEqual([one.seen[0]?.[0]]);
        expect(newest.seen[0]).toMatchObject({ seq: 1, key: "model", session: s1 });

        yield* pico.write(s1, model("B"));
        yield* until("B", () => newest.seen.length > 1);
        const [, , , , result, , , reply] = s1Entries;
        if (result === undefined || reply === undefined) throw new Error("no such entries");
        yield* pico.write(s2, model("in S2"));
        yield* pico.write(s1, result, reply, note("last"));
        yield* until("the last entry", () => one.seen.at(-1)?.at(-1)?.data === "last");
        yield* quiet;
        expect(dataOf(newest.seen.slice(1))).toStrictEqual([model("B").data]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "comes from the device in a window that starts without pico/server, and the same subscription goes on with a switch made meanwhile once it is back",
    () =>
      Effect.gen(function* () {
        const { pico, server, file } = yield* started;
        yield* pico.write(s1, model("B"));
        const first = yield* openWindow(pico, file);
        const seen = yield* first.read(first.entries.of(s1));
        yield* until("S1", () => seen.seen.length > 0);
        yield* first.close;
        yield* server.stop;

        const window = yield* openWindow(pico, file);
        const newest = yield* window.read(window.entries.latest(s1, "model"));
        yield* until("B", () => newest.seen.length > 0);
        yield* window.reconnect(Effect.andThen(pico.start, pico.write(s1, model("C"))));
        yield* until("C", () => newest.seen.length > 1);
        expect(dataOf(newest.seen)).toStrictEqual([model("B").data, model("C").data]);
        expect(newest.ended).toStrictEqual([]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is null while the device holds none, then the one pico/server has, then each later one, though no conversation shows the session, for a kind of any plugin",
    () =>
      Effect.gen(function* () {
        const { pico, file } = yield* started;
        const window = yield* openWindow(pico, file);
        const models = yield* window.read(window.entries.latest(s1, "model"));
        const todos = yield* window.read(window.entries.latest(s1, "acme/todo"));
        const plans = yield* window.read(window.entries.latest(s1, "acme/plan"));
        yield* until("A", () => models.seen.at(-1)?.seq === 1);
        yield* pico.write(s1, model("B"), { kind: "acme/plan", data: "first" });
        yield* until("the plan", () => plans.seen.length > 1);
        expect(dataOf(models.seen)).toStrictEqual([
          null,
          s1Entries[0]?.data ?? null,
          model("B").data,
        ]);
        expect(dataOf(plans.seen)).toStrictEqual([null, "first"]);
        expect(dataOf(todos.seen)).toStrictEqual([null, { items: ["a"] }]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "comes again in full once the entry's content is loaded, and not for an older one",
    () =>
      Effect.gen(function* () {
        const { pico, file } = yield* started;
        const window = yield* openWindow(pico, file);
        const newest = yield* window.read(window.entries.latest(s1, "tool-result"));
        yield* until("the result", () => newest.seen.at(-1)?.seq === 15);
        const older = yield* window.read(window.entries.load(s1, [Seq.make(5)]));
        yield* until("the older content", () => older.ended.length > 0);
        const loading = yield* window.read(window.entries.load(s1, [Seq.make(15)]));
        yield* until("the content", () => loading.ended.length > 0);
        yield* quiet;
        expect(dataOf(newest.seen)).toStrictEqual([
          null,
          { call: "c3", failed: false },
          s1Entries[14]?.data,
        ]);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "shares one outline subscription with the conversation and every other reader of the session, which stops when the last of them leaves",
    () =>
      Effect.gen(function* () {
        const { pico, file } = yield* started;
        const window = yield* openWindow(pico, file);
        const readers = [
          yield* window.read(window.entries.of(s1)),
          yield* window.read(window.entries.latest(s1, "model")),
          yield* window.read(window.entries.latest(s1, "model")),
        ] as const;
        yield* until("all three", () => readers.every(({ seen }) => seen.at(-1) != null));
        yield* quiet;
        expect(window.asked("outline")).toStrictEqual([{ session: s1, after: 0 }]);
        yield* readers[0].leave;
        yield* readers[1].leave;
        yield* quiet;
        expect(window.openOutlines()).toBe(1);
        yield* readers[2].leave;
        yield* until("no subscription", () => window.openOutlines() === 0);
        expect(window.asked("outline")).toHaveLength(1);
      }).pipe(Effect.scoped),
    30_000,
  );
});
