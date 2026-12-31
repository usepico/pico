import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { tempDir } from "@usepico/kernel/testing";
import { SessionId } from "@usepico/transcript/api";
import { EntriesFailed } from "@usepico/ui/client";
import { makePico, note, openWindow, until } from "../../../test/entries.ts";

const sessions = Array.from({ length: 300 }, (_, n) =>
  SessionId.make(`01KDVDNA00${String(n).padStart(2, "0")}0S0A7AS7VS1T4T`.slice(0, 26)),
);

describe("one connection reporting many deleted sessions", () => {
  it.live(
    "tells an open tab within two seconds when 300 deleted sessions are each answered after 100 ms",
    () =>
      Effect.gen(function* () {
        const pico = yield* makePico;
        yield* pico.start;
        expect(new Set(sessions).size).toBe(300);
        yield* Effect.forEach(
          sessions,
          (id) => Effect.andThen(pico.create(id), pico.write(id, note("x"))),
          { concurrency: 16 },
        );
        const file = `${yield* tempDir}/device.db`;
        const first = yield* openWindow(pico, file);
        const reads = yield* Effect.forEach(sessions, (id) => first.read(first.entries.of(id)));
        yield* until("all stored", () => reads.every(({ seen }) => seen.length > 0));
        yield* first.close;
        yield* Effect.forEach(sessions, (id) => pico.remove(id), { concurrency: 16 });

        const open = SessionId.make(sessions.at(0) ?? "");
        const window = yield* openWindow(pico, file);
        window.delayWasDeleted(100);
        const tab = yield* window.read(window.entries.of(open));
        const started = Date.now();
        yield* Effect.sleep(5).pipe(Effect.repeat({ until: () => tab.ended.length > 0 }));
        expect(Date.now() - started).toBeLessThan(2000);
        expect(tab.ended).toStrictEqual([Exit.fail(EntriesFailed.Deleted())]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
