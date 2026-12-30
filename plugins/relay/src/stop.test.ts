import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { paired, pairClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { until } from "../test/time.ts";

describe("pico/relay when pico stops", { timeout: 30_000 }, () => {
  it.effect("closes its connection to the relay and every phone's", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const first = yield* pairClient(yield* pico.link);
      const second = yield* pairClient(yield* pico.link);
      yield* pico.stop;
      for (const phone of [first, second])
        expect(
          (yield* Effect.flip(phone.call(ProbeApi.actions.echo.name, { text: "hi" })))._tag,
        ).toBe("Disconnected");
      yield* until(() => proxy.open("control").length + proxy.open("server").length === 0);
      expect(proxy.links("control")).toHaveLength(1);
      expect(proxy.links("server")).toHaveLength(2);
    }).pipe(Effect.scoped),
  );
});
