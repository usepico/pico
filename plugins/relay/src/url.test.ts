import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { serve } from "@usepico/relay-service/local";
import { RelayUrl } from "@usepico/relay/api";
import { boot, paired, pairClient } from "../test/pico.ts";
import { recordingConnections } from "../test/outgoing.ts";
import { ProbeApi } from "../test/probe.ts";
import { relayProxy } from "../test/proxy.ts";
import { settled, until } from "../test/time.ts";

describe("the address setting", () => {
  it.effect.each([
    ["wss://relay.example", "wss://relay.example"],
    ["wss://relay.example:8443", "wss://relay.example:8443"],
    ["wss://relay.example/", "wss://relay.example"],
    ["ws://127.0.0.1:8787", "ws://127.0.0.1:8787"],
    ["ws://127.8.8.8:8787", "ws://127.8.8.8:8787"],
    ["ws://localhost:8787", "ws://localhost:8787"],
    ["ws://[::1]:8787", "ws://[::1]:8787"],
  ] as const)("takes %s and keeps %s", ([given, kept]) =>
    Effect.gen(function* () {
      expect(yield* Schema.decodeEffect(RelayUrl)(given)).toBe(kept);
    }),
  );

  it.effect("is saved as pico keeps it, and nothing else of the address", () =>
    Effect.gen(function* () {
      const pico = yield* boot(yield* tempDir, undefined);
      expect(yield* pico.setUrl("ws://127.0.0.1:9/")).toStrictEqual({ _tag: "Saved" });
      expect(yield* pico.url).toBe("ws://127.0.0.1:9");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    "ws://relay.example",
    "ws://127.0.0.1.evil.example",
    "ws://localhost.evil.example",
    "ws://192.168.1.2:8787",
    "https://relay.example",
    "http://127.0.0.1:8787",
    "wss://relay.example/path",
    "wss://relay.example?a=b",
    "wss://relay.example#a",
    "wss://relay.example?",
    "wss://relay.example#",
    "wss://relay.example/hidden/..",
    "wss://relay.example\\path",
    "wss://relay.example ",
    "wss://@relay.example",
    "wss://user:hunter2@relay.example",
    "ws://127.0.0.1@evil.example",
    "relay.example",
    "",
  ])("refuses %s without quoting it, and saves nothing", (given) =>
    Effect.gen(function* () {
      const pico = yield* boot(yield* tempDir, undefined);
      const answer = yield* pico.setUrl(given);
      expect(answer).toStrictEqual({
        _tag: "Refused",
        problems: [
          {
            key: "pico/relay/url",
            path: [],
            message: expect.stringContaining("Expected wss:// and a host"),
          },
        ],
      });
      expect(Formatter.format(answer)).not.toContain("hunter2");
      expect(yield* pico.url).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps pico/relay off the network while no address is saved, and offer says to set one, and is dialed once one is saved",
    () =>
      Effect.gen(function* () {
        const without = yield* recordingConnections(
          Effect.gen(function* () {
            const pico = yield* boot(yield* tempDir, undefined);
            expect(pico.status).toStrictEqual({ _tag: "On" });
            expect((yield* Effect.flip(pico.offer)).message).toBe(
              "no relay is set: set pico/relay/url, the relay's address, in pico's settings, such as wss://relay.example",
            );
            expect(yield* pico.devices).toStrictEqual([]);
            yield* settled;
          }),
        );
        expect(without).toStrictEqual([]);
        const url = "ws://127.0.0.1:9";
        const dialed = yield* recordingConnections(
          Effect.andThen(boot(yield* tempDir, url), settled),
        );
        expect(dialed.map((each) => each.split("?")[0])).toStrictEqual([`WebSocket ${url}/ws`]);
      }).pipe(Effect.scoped),
  );
});

const second = Effect.gen(function* () {
  const { url } = yield* serve();
  return yield* relayProxy(url);
});

describe("a saved address while pico runs", () => {
  it.effect(
    "connects to the first address, then drops its connections, the phones' too, and connects to the second",
    () =>
      Effect.gen(function* () {
        const { pico, proxy: first } = yield* paired;
        const other = yield* second;
        yield* until(() => first.open("control").length === 1);
        const phone = yield* pairClient(yield* pico.link);
        yield* until(() => first.open("server").length === 1);
        expect(other.links("control")).toHaveLength(0);

        expect(yield* pico.setUrl(other.url)).toStrictEqual({ _tag: "Saved" });
        yield* until(() => other.open("control").length === 1);

        yield* until(() => first.open("control").length + first.open("server").length === 0);
        expect(
          (yield* Effect.flip(phone.call(ProbeApi.actions.echo.name, { text: "hi" })))._tag,
        ).toBe("Disconnected");
        expect((yield* pico.link).startsWith(`usepico://pair?offer=`)).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("reconnects nothing when the same address or another setting is saved", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      yield* until(() => proxy.open("control").length === 1);
      yield* pico.setUrl(proxy.url);
      yield* pico.saveOther;
      yield* settled;
      expect(proxy.links("control")).toHaveLength(1);
      expect(proxy.open("control")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("disconnects when the address is cleared", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      yield* until(() => proxy.open("control").length === 1);
      yield* pico.setUrl(null);
      yield* until(() => proxy.open("control").length === 0);
      expect((yield* Effect.flip(pico.offer)).message).toContain("no relay is set");
    }).pipe(Effect.scoped),
  );
});
