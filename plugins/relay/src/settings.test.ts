import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { relay } from "@usepico/relay";
import { boot } from "../test/pico.ts";
import { recordingConnections } from "../test/outgoing.ts";
import { settled } from "../test/time.ts";

const settingsOf = (url: string) => {
  if (relay.settings === undefined) throw new Error("pico/relay takes no settings");
  return Schema.decodeEffect(relay.settings)({ url });
};

describe("the url setting", () => {
  it.effect.each([
    ["wss://relay.example", "wss://relay.example"],
    ["wss://relay.example:8443", "wss://relay.example:8443"],
    ["wss://relay.example/", "wss://relay.example"],
    ["ws://127.0.0.1:8787", "ws://127.0.0.1:8787"],
    ["ws://127.8.8.8:8787", "ws://127.8.8.8:8787"],
    ["ws://localhost:8787", "ws://localhost:8787"],
    ["ws://[::1]:8787", "ws://[::1]:8787"],
  ] as const)("takes %s as %s", ([given, taken]) =>
    Effect.gen(function* () {
      expect(yield* settingsOf(given)).toStrictEqual({ url: taken });
    }),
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
  ])("rejects %s without quoting it", (given) =>
    Effect.gen(function* () {
      const { message } = yield* Effect.flip(settingsOf(given));
      expect(message).toContain("Expected wss:// and a host");
      expect(message).toContain('["url"]');
      expect(message).not.toContain("hunter2");
    }),
  );

  it.effect(
    "keeps pico/relay off the network while it is not set, and offer says to set it, and is dialed once it is set",
    () =>
      Effect.gen(function* () {
        const without = yield* recordingConnections(
          Effect.gen(function* () {
            const pico = yield* boot(yield* tempDir, undefined);
            expect(pico.status).toStrictEqual({ _tag: "On" });
            expect((yield* Effect.flip(pico.offer)).message).toBe(
              'no relay is set: set url in [plugins."@usepico/relay"] in pico.toml, such as url = "wss://relay.example"',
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
