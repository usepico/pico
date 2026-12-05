import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonFileOf, homeWith, spawned } from "../test/daemon-process.ts";

describe("pico-daemon's home", () => {
  it.live(
    "is --home, else PICO_HOME, else ~/.pico-next",
    () =>
      Effect.gen(function* () {
        const root = yield* homeWith();
        const named = yield* spawned("shortIdle", ["--home", `${root}/named`], {
          PICO_HOME: `${root}/env`,
          HOME: root,
        });
        const namedPort = yield* named.ready;
        expect((yield* daemonFileOf(`${root}/named`)).port).toBe(namedPort);

        const env = yield* spawned("shortIdle", [], { PICO_HOME: `${root}/env`, HOME: root });
        const envPort = yield* env.ready;
        expect((yield* daemonFileOf(`${root}/env`)).port).toBe(envPort);

        const fallback = yield* spawned("shortIdle", [], { HOME: root });
        const fallbackPort = yield* fallback.ready;
        expect((yield* daemonFileOf(`${root}/.pico-next`)).port).toBe(fallbackPort);
      }),
    60_000,
  );
});
