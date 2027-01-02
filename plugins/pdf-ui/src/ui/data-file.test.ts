import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { dataFile } from "@usepico/pdf-ui/testing";
import { Copies, Daemon, type DaemonFailed } from "@usepico/ui/client";
import { type Kept, memoryCopiesOver } from "@usepico/ui/testing";

const name = "cmaps/UniGB-UCS2-H.bcmap";
const bytes = new Uint8Array([1, 2, 3]);

// A device with the copies given and a pico that answers each read, or fails it.
const device = (kept: Map<string, Map<string, Kept>>, failed?: DaemonFailed) => {
  const asked: Array<unknown> = [];
  const daemon = Daemon.of({
    call: (action, input) => {
      asked.push([action.name, input]);
      return (
        failed === undefined ? Effect.succeed({ data: bytes }) : Effect.fail(failed)
      ) as never;
    },
    subscribe: () => {
      throw new Error("no stream is read");
    },
  });
  const read = (version: string) =>
    dataFile(version, name).pipe(
      Effect.provideService(Copies, memoryCopiesOver(kept)),
      Effect.provideService(Daemon, daemon),
    );
  return { asked, read };
};

it.effect("is asked of pico once, and then read from this device while pico is away", () =>
  Effect.gen(function* () {
    const kept = new Map<string, Map<string, Kept>>();
    const first = device(kept);
    expect(yield* first.read("1.0")).toStrictEqual(bytes);
    expect(first.asked).toStrictEqual([["pico/pdf-ui/read", { name }]]);
    yield* Effect.yieldNow;
    const offline = device(kept, { _tag: "Offline", reason: "away" });
    expect(yield* offline.read("1.0")).toStrictEqual(bytes);
    expect(offline.asked).toStrictEqual([]);
  }),
);

it.effect("kept for one version of pdf.js is not read by another", () =>
  Effect.gen(function* () {
    const kept = new Map<string, Map<string, Kept>>();
    yield* device(kept).read("1.0");
    yield* Effect.yieldNow;
    const offline = device(kept, { _tag: "Offline", reason: "away" });
    expect((yield* Effect.flip(offline.read("2.0")))._tag).toBe("Offline");
  }),
);
