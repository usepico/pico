import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  homeWith,
  markerIn,
  exists,
  daemonFileOf,
  spawned,
  until,
} from "../test/daemon-process.ts";

const silentSocket = (url: string) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly closed: () => boolean }>((resume) => {
      let closed = false;
      const socket = new WebSocket(url);
      socket.addEventListener("open", () => resume(Effect.succeed({ closed: () => closed })));
      socket.addEventListener("close", () => {
        closed = true;
      });
    }),
    () => Effect.void,
  );

describe("the daemon's liveness check", () => {
  it.live(
    "drops a frozen client within the idle timeout, which ends its subscription, and keeps a live client that sends nothing",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["probe"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        const port = yield* daemon.ready;
        const { token } = yield* daemonFileOf(home);
        const quiet = yield* silentSocket(`ws://127.0.0.1:${port}/rpc?token=${token}`);
        const quietSince = yield* Clock.currentTimeMillis;
        const client = yield* spawned("subscriber", [home, "frozen"]);
        yield* client.printed("subscribed");
        yield* client.signal("SIGSTOP");
        const frozenAt = yield* Clock.currentTimeMillis;
        yield* until(
          exists(markerIn(home, "ticks-stopped-frozen")),
          "the frozen subscription to end",
          "40 seconds",
        );
        const dropped = (yield* Clock.currentTimeMillis) - frozenAt;
        expect(dropped).toBeGreaterThan(4_000);
        expect(dropped).toBeLessThan(20_000);
        yield* Effect.sleep(Math.max(0, quietSince + 20_000 - (yield* Clock.currentTimeMillis)));
        expect(quiet.closed()).toBe(false);
      }),
    60_000,
  );
});
