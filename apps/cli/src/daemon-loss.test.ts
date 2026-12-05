import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { daemonDouble } from "../test/daemon-double.ts";
import {
  agent,
  cliMain,
  daemonOn,
  exists,
  exitedWithin,
  homeWith,
  markerIn,
  type Signal,
  spawned,
  until,
} from "../test/processes.ts";

const session = "01J0SMKTEST000000000000000";

const lostMidRequest = (signal: Signal) =>
  Effect.gen(function* () {
    const home = yield* homeWith();
    const daemon = yield* daemonOn(home);
    const call = yield* agent(home.root, [
      "call",
      "smoke_wait",
      '{"millis":600000}',
      "--session",
      session,
      "--home",
      home.home,
    ]);
    const subscription = yield* agent(home.root, [
      "subscribe",
      "smoke_ticks",
      '{"label":"lost"}',
      "--home",
      home.home,
    ]);
    yield* until(exists(markerIn(home.home, "wait-started")), "the call's handler");
    yield* subscription.printed("1\n");
    yield* daemon.signal(signal);
    const since = yield* Clock.currentTimeMillis;
    const [called, subscribed] = yield* Effect.all(
      [exitedWithin(call, since), exitedWithin(subscription, since)],
      { concurrency: 2 },
    );
    expect(called.code).toBe(69);
    expect(call.stdout()).toBe("");
    expect(call.stderr()).toMatch(
      /^pico-agent: lost the connection to the daemon \(.+\); the call may or may not have taken effect\n$/u,
    );
    expect(subscribed.code).toBe(69);
    expect(subscription.stderr()).toMatch(
      /^pico-agent: lost the connection to the daemon \(.+\)\n$/u,
    );
    return Math.max(called.millis, subscribed.millis);
  });

describe("pico-agent when the daemon goes away mid-request", () => {
  it.live(
    "exits 69 within 2 s from a call and a subscription when the daemon is killed or stopped",
    () =>
      Effect.gen(function* () {
        expect(yield* Effect.scoped(lostMidRequest("SIGKILL"))).toBeLessThan(2_000);
        expect(yield* Effect.scoped(lostMidRequest("SIGTERM"))).toBeLessThan(2_000);
      }),
    60_000,
  );

  it.live(
    "exits 69 within 15 s from a call and a subscription when the daemon freezes",
    () =>
      Effect.gen(function* () {
        expect(yield* lostMidRequest("SIGSTOP")).toBeLessThan(15_000);
      }),
    60_000,
  );

  it.live(
    "exits 0 as soon as its output is printed, also when the daemon froze after it answered",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const daemon = yield* daemonOn(home);
        const length = 1_000_000;
        const pipeline = yield* spawned(
          [
            "bash",
            "-c",
            `"$0" --no-install "$1" call smoke_blob '{"length":${length}}' --home "$2" | { dd bs=64 count=1 of=/dev/null 2> /dev/null; kill -STOP "$3"; wc -c; }; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
            home.home,
            String(daemon.pid),
          ],
          home.root,
        );
        const since = yield* Clock.currentTimeMillis;
        const { code, millis } = yield* exitedWithin(pipeline, since);
        expect(code).toBe(0);
        expect(Number(pipeline.stdout().trim())).toBe(`"${"x".repeat(length)}"\n`.length - 64);
        expect(millis).toBeLessThan(5_000);
      }),
    60_000,
  );

  it.live(
    "opens one connection and never another, also when the daemon drops it while the answer is still printing",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const length = 1_000_000;
        const daemon = yield* daemonDouble(home.home, {
          answer: Effect.succeed({ _tag: "Success", output: "x".repeat(length) }),
        });
        const answered = `${home.root}/answered`;
        const released = `${home.root}/released`;
        const pipeline = yield* spawned(
          [
            "bash",
            "-c",
            `"$0" --no-install "$1" call smoke_blob --home "$2" | { dd bs=1 count=1 of=/dev/null 2> /dev/null; : > "$3"; until [ -e "$4" ]; do sleep 0.02; done; wc -c; }; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
            home.home,
            answered,
            released,
          ],
          home.root,
        );
        yield* until(exists(answered), "the answer's first byte on stdout");
        yield* daemon.drop;
        // effect/rpc's default retry policy reconnects 500 ms after a drop.
        yield* Effect.timeoutOption(daemon.reconnected, "2 seconds");
        yield* Effect.promise(() => Bun.write(released, ""));
        expect(yield* pipeline.exited).toBe(0);
        expect(Number(pipeline.stdout().trim())).toBe(`"${"x".repeat(length)}"\n`.length - 1);
        expect(yield* daemon.connections).toBe(1);
      }),
    60_000,
  );
});
