import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { logged } from "../../test/logged.ts";
import { always } from "../../test/acme.ts";
import { nth, world } from "../../test/pico.ts";

const labelled = "acme/ci/labelled";

describe("the label of an execution", () => {
  it.effect("is made from the payload when a start, a cron run and a child save it", () =>
    Effect.gen(function* () {
      const { pico, quiet, now, moveTo } = yield* world();
      const { start, ended, list } = yield* pico({
        crons: always({ expression: "* * * * *", payload: () => ({ repo: "cron-repo" }) }),
      });
      yield* start(nth(1), "acme/ci/check", { repo: "r" });
      yield* start(nth(2), labelled, { text: "x", how: "child" });
      yield* ended(nth(2));
      yield* moveTo(now() + 60_000);
      yield* quiet;
      const labels = new Map((yield* list({})).map(({ id, label }) => [id, label]));
      expect(labels.get(nth(1))).toBe("r head");
      expect(labels.get(nth(2))).toBe("x");
      expect([...labels].filter(([id]) => id.includes("@")).map(([, label]) => label)).toEqual([
        "cron-repo head",
      ]);
      expect([...labels.values()]).toContain("commit x");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is null with one log line, and an execution that succeeds, when the label function throws or answers no text",
    () =>
      Effect.gen(function* () {
        const { pico, quiet } = yield* world();
        const client = yield* pico();
        const { value: seen, lines } = yield* logged(
          Effect.gen(function* () {
            yield* client.start(nth(1), labelled, { text: "a", how: "throws" });
            yield* client.start(nth(2), labelled, { text: "b", how: "number" });
            return [(yield* client.ended(nth(1))).status, (yield* client.ended(nth(2))).status];
          }),
        );
        yield* quiet;
        expect(seen).toEqual(["succeeded", "succeeded"]);
        expect((yield* client.list({})).map(({ label }) => label)).toEqual([null, null]);
        expect(lines.filter(({ text }) => text.includes("has no label"))).toHaveLength(2);
        expect(lines.filter(({ text }) => text.includes(nth(1)))).toHaveLength(1);
        expect(lines.filter(({ text }) => text.includes("answered number, not text"))).toHaveLength(
          1,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is null with one bounded line of log, and a run, when the label function throws a value with no text or a long message",
    () =>
      Effect.gen(function* () {
        const { pico, quiet } = yield* world();
        const client = yield* pico();
        const { value: seen, lines } = yield* logged(
          Effect.gen(function* () {
            yield* client.start(nth(1), labelled, { text: "a", how: "hostile" });
            yield* client.start(nth(2), labelled, { text: "b", how: "wordy" });
            yield* client.start(nth(3), labelled, { text: "c", how: "throws" });
            return yield* Effect.forEach([nth(1), nth(2), nth(3)], (id) => client.ended(id));
          }),
        );
        yield* quiet;
        expect(seen.map(({ status }) => status)).toEqual(["succeeded", "succeeded", "succeeded"]);
        expect((yield* client.list({})).map(({ label }) => label)).toEqual([null, null, null]);
        const own = (id: string) => lines.filter(({ text }) => text.includes(`${id} has no label`));
        expect(own(nth(1))).toHaveLength(1);
        expect(own(nth(2))).toHaveLength(1);
        expect(own(nth(2))[0]?.text.length).toBeLessThan(300);
        expect(own(nth(2))[0]?.text).not.toContain("\n");
        expect(own(nth(3))[0]?.text).toContain("its label function threw: no label today");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one line of at most 200 characters, and null for blank text or without a label function",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* world();
        const { start, ended, list } = yield* pico();
        const long = `first\n\n  second\t${"x".repeat(500)}`;
        yield* start(nth(1), labelled, { text: long, how: "text" });
        yield* start(nth(2), labelled, { text: " \n ", how: "text" });
        yield* start(nth(3), "acme/tests/queued", { name: "a", group: "G" });
        for (const n of [1, 2, 3]) yield* ended(nth(n));
        const [third, second, first] = yield* list({});
        expect(first?.label).toMatch(/^first second x+…$/u);
        expect(first?.label?.length).toBe(200);
        yield* start(nth(4), labelled, { text: "b".repeat(200), how: "text" });
        yield* start(nth(5), labelled, { text: "c".repeat(201), how: "text" });
        yield* start(nth(6), labelled, { text: `${"d".repeat(198)}😀😀`, how: "text" });
        for (const n of [4, 5, 6]) yield* ended(nth(n));
        const [pair, over, exact] = yield* list({});
        expect(exact?.label).toBe("b".repeat(200));
        expect(over?.label).toBe(`${"c".repeat(199)}…`);
        expect(pair?.label).toBe(`${"d".repeat(198)}…`);
        expect(second?.label).toBeNull();
        expect(third?.label).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("stays in list when the plugin that made it is off after a restart", () =>
    Effect.gen(function* () {
      const its = yield* world();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { start, ended } = yield* its.pico();
          yield* start(nth(1), labelled, { text: "kept", how: "text" });
          yield* ended(nth(1));
        }),
      );
      const { list, watch } = yield* Effect.map(its.pico({ off: ["ci"] }), (client) => ({
        list: client.list({}),
        watch: client.reader("pico/automation/watch", {}),
      }));
      expect((yield* list).map(({ label }) => label)).toEqual(["kept"]);
      const reader = yield* watch;
      yield* its.waitFor(() => reader.items.length > 0);
      expect(reader.items).toMatchObject([[{ label: "kept" }]]);
    }).pipe(Effect.scoped),
  );
});

describe("the errorLine of an execution", () => {
  it.effect(
    "is one bounded line for a declared error and a thrown one, while get has all of it",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* world();
        const { start, ended, list, execution, interrupt } = yield* pico();
        yield* start(nth(1), "acme/ci/deploy", { name: "web-1" });
        yield* start(nth(2), "acme/ci/loud", { name: "l" });
        yield* start(nth(3), "acme/tests/run", { sha: "ok" });
        for (const n of [1, 2, 3]) yield* ended(nth(n));
        const [ok, loud, deploy] = yield* list({});
        expect(deploy?.errorLine).toBe('{"host":"web-1","code":7}');
        yield* start(nth(5), "acme/ci/refused", { name: "r" });
        expect((yield* ended(nth(5))).errorLine).toBe("refused by the host");
        expect(loud?.errorLine).toMatch(/^error 0 error 1 error 2 .*…$/u);
        expect(loud?.errorLine?.length).toBe(200);
        expect(loud?.errorLine).not.toMatch(/\n/u);
        expect(ok?.errorLine).toBeNull();
        yield* start(nth(4), "acme/ci/nap", { seconds: 60 });
        yield* interrupt(nth(4));
        expect((yield* ended(nth(4))).errorLine).toBeNull();
        const full = yield* execution(nth(2));
        expect(full.error).toMatch(/^error 0\nerror 1\n.*\nerror 499$/su);
        expect(full.errorLine).toBe(loud?.errorLine);
      }).pipe(Effect.scoped),
  );
});
