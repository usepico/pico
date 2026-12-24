import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { paired, pairClient, resumeClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { idlePhone } from "../test/raw-phone.ts";
import { elapse, settled, until } from "../test/time.ts";

const { echo } = ProbeApi.actions;
const cap = 32;

describe("phones that dial and never finish the handshake", () => {
  it.effect(
    "hold 32 connections at most, the oldest making room for the newest, while a paired phone keeps working and another gets in",
    () =>
      Effect.gen(function* () {
        const { pico, proxy } = yield* paired();
        const link = yield* pico.link;
        const phone = yield* pairClient(link);
        const works = Effect.map(phone.call(echo.name, { text: "hi" }), ({ _tag }) => _tag);
        const idle: Array<{ readonly closed: () => boolean }> = [];
        for (let dialed = 1; dialed <= cap + 8; dialed++) {
          idle.push(yield* idlePhone(link));
          yield* until(() => proxy.links("server").length === 1 + dialed);
          yield* settled;
          expect(proxy.open("server")).toHaveLength(1 + Math.min(dialed, cap));
        }
        expect(idle.map(({ closed }) => closed())).toStrictEqual([
          ...Array.from({ length: 8 }, () => true),
          ...Array.from({ length: cap }, () => false),
        ]);
        expect(yield* works).toBe("Success");
        const again = yield* resumeClient(link, phone.credential);
        expect((yield* again.call(echo.name, { text: "hi" }))._tag).toBe("Success");
        yield* elapse(Duration.seconds(15));
        expect(proxy.open("server")).toHaveLength(2);
        yield* pairClient(yield* pico.link, "late");
        expect(yield* works).toBe("Success");
      }).pipe(Effect.scoped),
  );
});
