// A source that reads the server.json in serverDir from disk, and the end of the wait before a
// front end asks its source again.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { readServerFile } from "@usepico/server/protocol";
import { type ConnectionSource, loopback } from "@usepico/ui-page/front-end";

export const serverFileIn = (serverDir: string): ConnectionSource =>
  readServerFile(serverDir).pipe(Effect.map(loopback), Effect.provide(BunFileSystem.layer));

// Ends the window's one-second wait before it tries pico/server again, and moves the test clock no
// further: the connection's answer and liveness timeouts run on it too, and they fire if it moves
// on while a real socket opens.
export const retryNow = TestClock.testClockWith((clock) =>
  Effect.yieldNow.pipe(
    Effect.repeat({
      until: () => {
        const { timestamp, sleeps } = clock.stateUnsafe();
        return sleeps.some(([due]) => due === timestamp + 1_000);
      },
    }),
    Effect.andThen(clock.adjust("1 second")),
  ),
);
