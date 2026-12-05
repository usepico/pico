import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { connect } from "@pico/protocol";
import {
  daemonFileOf,
  exists,
  homeWith,
  markerIn,
  spawned,
  until,
} from "../test/daemon-process.ts";
import { rawConnection } from "../test/raw-connection.ts";

const failureTag = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : exit;

describe("pico-daemon on SIGTERM", () => {
  it.live(
    "stops reading requests and closes every connection, which interrupts calls and subscriptions, then removes daemon.json, closes the host and exits 0",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["probe"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        const port = yield* daemon.ready;
        const client = yield* connect(yield* daemonFileOf(home));
        yield* client.Call({ action: "probe_arm", input: { port } });
        const slow = yield* Effect.forkChild(client.Call({ action: "probe_slow", input: {} }));
        const ticks = yield* Effect.forkChild(
          Stream.runDrain(client.Subscribe({ action: "probe_ticks", input: { label: "open" } })),
        );
        yield* until(exists(markerIn(home, "slow-started")), "the slow call's handler");
        const raw = yield* rawConnection(port, (yield* daemonFileOf(home)).token);
        expect(raw.call("probe_mark", { label: "before" })).toBe(true);
        yield* until(exists(markerIn(home, "before")), "a call on the open connection");

        const late: Array<string> = [];
        const sendLate = () => {
          const label = `late-${late.length}`;
          if (raw.call("probe_mark", { label })) late.push(label);
        };
        daemon.kill("SIGTERM");
        sendLate();
        const lateUntil = (yield* Clock.currentTimeMillis) + 2000;
        while (raw.closedWith() === undefined && (yield* Clock.currentTimeMillis) < lateUntil) {
          yield* Effect.sleep("1 millis");
          sendLate();
        }
        expect(yield* daemon.exited).toBe(0);

        expect(late.length).toBeGreaterThan(0);
        const reached = yield* Effect.filter(late, (label) => exists(markerIn(home, label)));
        expect(reached).toStrictEqual([]);
        expect(raw.closedWith()).toBe(1001);
        expect(failureTag(yield* Fiber.await(slow))).toMatchObject({ _tag: "RpcClientError" });
        expect(failureTag(yield* Fiber.await(ticks))).toMatchObject({ _tag: "RpcClientError" });
        expect(yield* exists(markerIn(home, "ticks-stopped-open"))).toBe(true);
        expect(yield* exists(markerIn(home, "port-refused"))).toBe(true);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        const log = daemon.stderr();
        const order = [
          "stopped listening",
          "removed daemon.json",
          "closing the host",
          "test/probe closes; its port check was refused",
          "closed the host",
          "released the home lock",
        ].map((line) => log.indexOf(line));
        expect(order).toStrictEqual(order.toSorted((a, b) => a - b));
        expect(order[0]).toBeGreaterThan(-1);
        expect(log).not.toContain("pico-daemon:");
      }),
    60_000,
  );

  it.live(
    "exits 1 and prints the cause when a plugin dies while the host closes",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["dying"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        yield* daemon.ready;
        daemon.kill("SIGTERM");
        expect(yield* daemon.exited).toBe(1);
        expect(daemon.stderr()).toMatch(/^pico-daemon: .*test\/dying broke while closing$/mu);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
      }),
    60_000,
  );
});
