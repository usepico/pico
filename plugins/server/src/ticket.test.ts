import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { tempDir } from "@usepico/kernel/testing";
import { connect } from "@usepico/server/client";
import { bootIn, chmod, statusOf, withProbe } from "../test/server.ts";
import { clientAt, early, ticketUrl, upgradeStatus } from "../test/ticket.ts";

const pathOf = (url: string) => {
  const { pathname, search } = new URL(url);
  return `${pathname}${search}`;
};

describe("pico/server/ticket", () => {
  it.effect(
    "answers a URL without its token that opens one connection, which works like any other, and 401 the second time",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const url = yield* ticketUrl(yield* connect(endpoint));
        expect(url).toMatch(
          new RegExp(`^ws://127\\.0\\.0\\.1:${endpoint.port}/rpc\\?ticket=[\\w-]{43}$`, "u"),
        );
        expect(url).not.toContain(endpoint.token);
        const client = yield* clientAt(url);
        expect(yield* client.call("test/probe/echo", { text: "hi" })).toStrictEqual({
          _tag: "Success",
          output: { text: "hi" },
        });
        expect(yield* upgradeStatus(url)).toBe(401);
        expect((yield* client.call("test/probe/echo", { text: "still open" }))._tag).toBe(
          "Success",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("answers 401 to a ticket 10 seconds after it was made", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* withProbe;
      const client = yield* connect(endpoint);
      const inTime = yield* ticketUrl(client);
      const late = yield* ticketUrl(client);
      yield* TestClock.adjust("9999 millis");
      yield* clientAt(inTime);
      yield* TestClock.adjust("1 millis");
      expect(yield* upgradeStatus(late)).toBe(401);
    }).pipe(Effect.scoped),
  );

  it.effect("answers 401 to a ticket it never made", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* withProbe;
      const at = `ws://127.0.0.1:${endpoint.port}/rpc`;
      expect(yield* upgradeStatus(`${at}?token=${endpoint.token}`)).toBe(101);
      for (const ticket of ["a".repeat(43), "", endpoint.token])
        expect(yield* upgradeStatus(`${at}?ticket=${ticket}`)).toBe(401);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers 401 to a ticket on a request that opens no websocket at /rpc, and leaves it for the one that does",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const url = yield* ticketUrl(yield* connect(endpoint));
        expect(yield* statusOf(endpoint.port, pathOf(url))).toBe(401);
        expect(yield* statusOf(endpoint.port, pathOf(url).replace("/rpc", "/other"))).toBe(401);
        expect(yield* upgradeStatus(url.replace("/rpc", "/other"))).toBe(401);
        const client = yield* clientAt(url);
        expect((yield* client.call("test/probe/echo", { text: "hi" }))._tag).toBe("Success");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a ticket asked for before it listens once it does, and fails when it could not start to",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { plugin, answer } = yield* early;
        const { dataDir } = yield* Effect.scoped(
          Effect.gen(function* () {
            const booted = yield* bootIn(yield* Effect.scope, root, [plugin]);
            yield* clientAt((yield* answer).url);
            return booted;
          }),
        );
        yield* chmod(dataDir, 0o500);
        const again = yield* early;
        yield* Effect.flip(bootIn(yield* Effect.scope, root, [again.plugin]));
        expect((yield* Effect.flip(again.answer)).message).toBe(
          "pico/server could not start to listen; pico's log says why",
        );
        yield* chmod(dataDir, 0o700);
      }).pipe(Effect.scoped),
  );
});
