import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { OfferLink } from "@usepico/relay/api";
import { generateNoiseKeyPair } from "@usepico/device-channel";
import { serve, type ObservedFrame } from "@usepico/relay-service/local";
import { tempDir } from "@usepico/kernel/testing";
import {
  boot,
  dial,
  linesInto,
  pair,
  paired,
  pairClient,
  rejection,
  resume,
} from "../test/pico.ts";
import { relayProxy } from "../test/proxy.ts";
import { secretsIn } from "../test/files.ts";
import { elapse } from "../test/time.ts";

describe("pico/relay/offer", { timeout: 20_000 }, () => {
  it.effect(
    "answers a usepico://pair link that expires in 10 minutes and holds the relay, the server id, the public key and a secret, and neither a private key, the route secret nor pico/server's token",
    () =>
      Effect.gen(function* () {
        const { pico, proxy, root } = yield* paired;
        yield* TestClock.adjust("5 seconds");
        const { link, expiresAt } = yield* pico.offer;
        expect(link).toMatch(/^usepico:\/\/pair\?offer=[\w-]+$/u);
        expect(expiresAt).toBe(605_000);
        const offer = yield* Schema.decodeEffect(OfferLink)(link);
        expect(offer).toStrictEqual({
          relay: proxy.url,
          serverId: expect.stringMatching(/^[\w-]{43}$/u),
          serverKey: expect.any(Uint8Array),
          secret: expect.stringMatching(/^[\w-]{43}$/u),
        });
        const json = Buffer.from(
          link.slice("usepico://pair?offer=".length),
          "base64url",
        ).toString();
        const { publicKey, ...secrets } = yield* secretsIn(root);
        expect(Buffer.from(offer.serverKey).toString("base64url")).toBe(publicKey);
        for (const secret of Object.values(secrets)) {
          expect(secret).toMatch(/^[\w-]{43}$/u);
          expect(json).not.toContain(secret);
        }
      }).pipe(Effect.scoped),
  );
});

describe("pairing", { timeout: 20_000 }, () => {
  it.effect(
    "admits the first phone that shows the link's secret and lists it with its name and times, and rejects the secret as unknown the second time",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        yield* TestClock.adjust("3 seconds");
        const phone = yield* pairClient(link, 'Sen\'s "iPhone"\n');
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
        expect(yield* rejection(pair(link))).toBe("unknown");
        expect(yield* pico.devices).toStrictEqual(devices);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a client that holds another host key at the handshake, shows the relay one handshake frame without the secret or the name, lists no device, and still takes the link's secret from the right key",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const seen: Array<ObservedFrame> = [];
        const { url } = yield* serve({ observe: (frame) => void seen.push(frame) });
        const pico = yield* boot(root, (yield* relayProxy(url)).url);
        const link = yield* pico.link;
        const { secret } = yield* Effect.orDie(Schema.decodeEffect(OfferLink)(link));
        const wrong = yield* Effect.flip(
          dial(
            link,
            (secret) => ({ _tag: "Pair", secret, deviceName: "intruder" }),
            undefined,
            generateNoiseKeyPair().publicKey,
          ),
        );
        expect(wrong._tag).toBe("HandshakeFailed");
        const clientFrames = seen.filter(({ role }) => role === "client");
        expect(clientFrames).toHaveLength(1);
        for (const { data } of clientFrames) {
          const text = Buffer.from(data).toString("latin1");
          expect(text).not.toContain(secret);
          expect(text).not.toContain("intruder");
        }
        expect(yield* pico.devices).toStrictEqual([]);
        yield* pair(link, "phone");
        expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["phone"]);
      }).pipe(Effect.scoped),
  );

  it.effect("rejects a link's secret as unknown once there is a newer link", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const first = yield* pico.link;
      const second = yield* pico.link;
      expect(yield* rejection(pair(first))).toBe("unknown");
      yield* pair(second);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a link's secret until 10 minutes have passed, and rejects it as expired from then on",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const inTime = yield* pico.link;
        // The relay seems silent through a jump, and is dialed again in the minute after it.
        yield* TestClock.adjust("9 minutes");
        yield* elapse(Duration.seconds(58), Duration.seconds(2));
        yield* TestClock.adjust("1999 millis");
        yield* pair(inTime);
        const late = yield* pico.link;
        yield* TestClock.adjust("9 minutes");
        yield* elapse(Duration.minutes(1), Duration.seconds(2));
        expect(yield* rejection(pair(late))).toBe("expired");
        expect(yield* rejection(pair(late))).toBe("expired");
        expect(yield* pico.devices).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("logs neither the link's secret nor what the phone sends or gets", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      yield* Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        const { secret } = yield* Schema.decodeEffect(OfferLink)(link);
        const phone = yield* pairClient(link, "forged\nline");
        yield* rejection(pair(link));
        yield* rejection(resume(link, { ...phone.credential, token: "forged\ntoken" }));
        yield* pico.revoke(phone.credential.deviceId);
        const logged = lines.join("\n");
        expect(logged).toContain("pico/relay is connected to");
        for (const kept of [secret, phone.credential.token, "forged", "ticket="])
          expect(logged).not.toContain(kept);
      }).pipe(Effect.provide(linesInto(lines)));
    }).pipe(Effect.scoped),
  );
});
