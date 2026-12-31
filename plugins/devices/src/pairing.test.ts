import { hostname } from "node:os";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { OfferLink } from "@usepico/devices/api";
import { generateNoiseKeyPair } from "@usepico/device-channel";
import {
  boot,
  booted,
  dial,
  linesInto,
  pair,
  pairClient,
  rejection,
  resume,
} from "../test/pico.ts";
import { tempDir } from "@usepico/kernel/testing";
import { recordingConnections } from "../test/outgoing.ts";
import { computer } from "../test/computer.ts";
import { settled } from "../test/time.ts";
import { secretsIn } from "../test/files.ts";

describe("pico/devices/offer", { timeout: 20_000 }, () => {
  it.effect(
    "answers a usepico://pair link that expires in 10 minutes and holds the public key, a secret and the routes, and neither a private key nor pico/server's token",
    () =>
      Effect.gen(function* () {
        const { pico, root } = yield* booted;
        yield* TestClock.adjust("5 seconds");
        const { link, expiresAt } = yield* pico.offer;
        expect(link).toMatch(/^usepico:\/\/pair\?offer=[\w-]+$/u);
        expect(expiresAt).toBe(605_000);
        const offer = yield* Schema.decodeEffect(OfferLink)(link);
        expect(offer).toStrictEqual({
          hostKey: expect.any(Uint8Array),
          secret: expect.stringMatching(/^[\w-]{43}$/u),
          routes: [{ _tag: "Relay", relay: "ws://127.0.0.1:9", serverId: "s".repeat(43) }],
        });
        const json = Buffer.from(
          link.slice("usepico://pair?offer=".length),
          "base64url",
        ).toString();
        const { publicKey, ...secrets } = yield* secretsIn(root);
        expect(Buffer.from(offer.hostKey).toString("base64url")).toBe(publicKey);
        for (const secret of Object.values(secrets)) {
          expect(secret).toMatch(/^[\w-]{43}$/u);
          expect(json).not.toContain(secret);
        }
      }).pipe(Effect.scoped),
  );
});

describe("pico/devices/offer and the computer's name", { timeout: 30_000 }, () => {
  it.live("answers the name a device gets when it pairs with the link", () =>
    Effect.gen(function* () {
      const { pico, root } = yield* booted;
      yield* computer("darwin", "echo Harbor");
      const { link, hostName } = yield* pico.offer;
      const folder = (root.split("/").pop() ?? "").replace(/^\./u, "");
      expect(hostName).toBe(`Harbor/${folder}`);
      expect((yield* pair(pico, link)).hostName).toBe(hostName);
    }).pipe(Effect.scoped),
  );

  it.live("answers with the hostname after 5 seconds when scutil hangs, and not a timeout", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      yield* computer("darwin", "/bin/sleep 30");
      const { hostName } = yield* pico.offer;
      expect(hostName).toContain(hostname());
    }).pipe(Effect.scoped),
  );

  it.live(
    "fails with what to turn on without waiting for the computer's name when no route exists",
    () =>
      Effect.gen(function* () {
        const pico = yield* boot(yield* tempDir, []);
        yield* computer("darwin", "/bin/sleep 30");
        const refused = yield* Effect.timeoutOption(Effect.flip(pico.offer), "600 millis");
        expect(Option.map(refused, ({ message }) => message)).toStrictEqual(
          Option.some(expect.stringContaining("pico/relay/url")),
        );
      }).pipe(Effect.scoped),
  );

  it.live("leaves the last link valid when the call ends while it reads the computer's name", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const first = yield* pico.link;
      yield* computer("darwin", "/bin/sleep 30");
      expect(yield* Effect.timeoutOption(pico.offer, "600 millis")).toStrictEqual(Option.none());
      yield* pair(pico, first);
    }).pipe(Effect.scoped),
  );
});

describe("pairing", { timeout: 20_000 }, () => {
  it.effect(
    "admits the first phone that shows the link's secret and lists it with its name and times, and rejects the secret as unknown the second time",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        yield* TestClock.adjust("3 seconds");
        const phone = yield* pairClient(pico, link, 'Sen\'s "iPhone"\n');
        expect(phone.credential.token).toMatch(/^[\w-]{43}$/u);
        const devices = [
          {
            id: phone.credential.deviceId,
            name: 'Sen\'s "iPhone"\n',
            pairedAt: 3000,
            lastSeenAt: 3000,
          },
        ];
        expect(yield* pico.devices).toStrictEqual(devices);
        expect(yield* rejection(pair(pico, link))).toBe("unknown");
        expect(yield* pico.devices).toStrictEqual(devices);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a client that holds another host key at the handshake, lists no device, and still takes the link's secret from the right key",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const wrong = yield* Effect.flip(
          dial(
            pico,
            link,
            (secret) => ({ _tag: "Pair", secret, deviceName: "intruder" }),
            generateNoiseKeyPair().publicKey,
          ),
        );
        expect(wrong._tag).toBe("HandshakeFailed");
        expect(yield* pico.devices).toStrictEqual([]);
        yield* pair(pico, link, "phone");
        expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["phone"]);
      }).pipe(Effect.scoped),
  );

  it.effect("rejects a link's secret as unknown once there is a newer link", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const first = yield* pico.link;
      const second = yield* pico.link;
      expect(yield* rejection(pair(pico, first))).toBe("unknown");
      yield* pair(pico, second);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a link's secret until 10 minutes have passed, and rejects it as expired from then on",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const inTime = yield* pico.link;
        yield* TestClock.adjust("599999 millis");
        yield* pair(pico, inTime);
        const late = yield* pico.link;
        yield* TestClock.adjust("10 minutes");
        expect(yield* rejection(pair(pico, late))).toBe("expired");
        expect(yield* rejection(pair(pico, late))).toBe("expired");
        expect(yield* pico.devices).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("logs neither the link's secret nor what the phone sends or gets", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      yield* Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const { secret } = yield* Schema.decodeEffect(OfferLink)(link);
        const phone = yield* pairClient(pico, link, "forged\nline");
        yield* rejection(pair(pico, link));
        yield* rejection(resume(pico, link, { ...phone.credential, token: "forged\ntoken" }));
        yield* pico.revoke(phone.credential.deviceId);
        const logged = lines.join("\n");
        for (const kept of [secret, phone.credential.token, "forged", "ticket="])
          expect(logged).not.toContain(kept);
      }).pipe(Effect.provide(linesInto(lines)));
    }).pipe(Effect.scoped),
  );
});

describe("a pico with no transport", { timeout: 20_000 }, () => {
  it.effect(
    "lists no device on a fresh home, opens no connection, and fails offer with what to turn on",
    () =>
      Effect.gen(function* () {
        const opened = yield* recordingConnections(
          Effect.gen(function* () {
            const pico = yield* boot(yield* tempDir, []);
            expect(pico.status).toStrictEqual({ _tag: "On" });
            expect(yield* pico.devices).toStrictEqual([]);
            const refused = yield* Effect.flip(pico.offer);
            expect(refused.message).toContain('enabled = true under [plugins."@usepico/relay"]');
            expect(refused.message).toContain("pico/relay/url");
            yield* settled;
          }),
        );
        expect(opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("the answer to a pairing", { timeout: 20_000 }, () => {
  it.live(
    "lists a device that dropped while pico read the computer's name, and spends the link",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        yield* computer("darwin", "/bin/sleep 3; echo Harbor");
        yield* Effect.scoped(pair(pico, link, "dropper").pipe(Effect.timeoutOption("600 millis")));
        expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["dropper"]);
        expect(yield* rejection(pair(pico, link))).toBe("unknown");
      }).pipe(Effect.scoped),
  );

  it.live("holds the name of the host, the computer's name and then the home's folder", () =>
    Effect.gen(function* () {
      const { pico, root } = yield* booted;
      const link = yield* pico.link;
      yield* computer("darwin", "echo Harbor");
      const { hostName } = yield* pair(pico, link);
      expect(hostName).toBe(`Harbor/${(root.split("/").pop() ?? "").replace(/^\./u, "")}`);
    }).pipe(Effect.scoped),
  );

  it.live("holds the name the computer has at each pairing, not the one it had at boot", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      yield* computer("darwin", 'echo "$TEST_COMPUTER_NAME"');
      const named = (name: string) =>
        Effect.gen(function* () {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              process.env["TEST_COMPUTER_NAME"] = name;
            }),
            () =>
              Effect.sync(() => {
                delete process.env["TEST_COMPUTER_NAME"];
              }),
          );
          const link = yield* pico.link;
          return (yield* pair(pico, link)).hostName.split("/")[0];
        }).pipe(Effect.scoped);
      expect([yield* named("Harbor"), yield* named("Quay")]).toStrictEqual(["Harbor", "Quay"]);
    }).pipe(Effect.scoped),
  );
});
