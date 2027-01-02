// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { installNative } from "../../test/native.ts";

const clock = { locale: "en-GB", hour12: false, timeZone: "UTC" };
let answer: unknown = { front: true, clock, pairings: [{ hostId: "a", pairing: "p" }] };
const native = installNative(
  { Hosts: ["pairings", "unpair", "counts", "openSession", "addListener"] },
  (_plugin, method) => (method === "pairings" ? answer : undefined),
);
const { nativeApp } = await import("@usepico/ui-mobile/app-shell");

it.effect("reads the pairings with the phone's clock, and says when the app is in front", () =>
  Effect.gen(function* () {
    answer = { front: true, clock, pairings: [{ hostId: "a", pairing: "p" }] };
    expect(yield* nativeApp.pairings).toStrictEqual({
      front: true,
      clock,
      pairings: [{ hostId: "a", pairing: "p" }],
    });
    answer = { front: true, clock: { ...clock, hour12: "yes" }, pairings: [] };
    expect(yield* Effect.flip(nativeApp.pairings)).toMatch(/hour12/u);
  }),
);

it.effect(
  "tells the app which pairing pico refused, how many sessions wait on each host, and which session to open",
  () =>
    Effect.gen(function* () {
      yield* nativeApp.unpair("host-a", "token-a");
      yield* nativeApp.tell({ "host-a": 2 });
      yield* nativeApp.openSession("host-b", "01S1");
      expect(
        native.calls
          .filter(({ method }) => method !== "pairings")
          .map(({ method, options }) => ({ method, options })),
      ).toStrictEqual([
        { method: "unpair", options: { hostId: "host-a", token: "token-a" } },
        { method: "counts", options: { waiting: { "host-a": 2 } } },
        { method: "openSession", options: { hostId: "host-b", session: "01S1" } },
      ]);
    }),
);
