import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { generateNoiseKeyPair } from "@usepico/device-channel";
import { OfferLink } from "@usepico/devices/api";
import { type ObservedFrame, serve } from "@usepico/relay-service/local";
import {
  linesInto,
  boot,
  dial,
  pair,
  paired,
  pairClient,
  rejection,
  resume,
  resumeClient,
} from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { relayProxy } from "../test/proxy.ts";
import { tappingTickets } from "../test/tickets.ts";
import { settled, until } from "../test/time.ts";

const { echo, feed } = ProbeApi.actions;

describe("a device that reaches pico through the relay", { timeout: 30_000 }, () => {
  it.effect("is told why it is refused before its connection closes", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const link = yield* pico.link;
      const { credential } = yield* pair(link);
      expect(yield* rejection(pair(link))).toBe("unknown");
      expect(yield* rejection(resume(link, { ...credential, token: "wrong" }))).toBe("unknown");
      yield* pico.revoke(credential.deviceId);
      expect(yield* rejection(resume(link, credential))).toBe("revoked");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails a client that holds another host key at the handshake, and shows the relay one handshake frame without the secret or the name",
    () =>
      Effect.gen(function* () {
        const seen: Array<ObservedFrame> = [];
        const { url } = yield* serve({ observe: (frame) => void seen.push(frame) });
        const pico = yield* boot(yield* tempDir, (yield* relayProxy(url)).url);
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
        const frames = seen.filter(({ role }) => role === "client");
        expect(frames).toHaveLength(1);
        for (const { data } of frames) {
          const text = Buffer.from(data).toString("latin1");
          expect(text).not.toContain(secret);
          expect(text).not.toContain("intruder");
        }
        expect(yield* pico.devices).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("loses its connection to the relay within a second of its revoke", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const device = yield* pairClient(yield* pico.link);
      yield* until(() => proxy.open("server").length === 1);
      const revokedAt = Date.now();
      yield* pico.revoke(device.credential.deviceId);
      yield* until(() => proxy.open("server").length === 0);
      expect(Date.now() - revokedAt).toBeLessThan(1000);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "loses its connection to the relay for its oldest connection once it has 8 newer ones, and keeps the 8",
    () =>
      Effect.gen(function* () {
        const { pico, proxy } = yield* paired;
        const link = yield* pico.link;
        const oldest = yield* pairClient(link);
        for (let count = 1; count <= 8; count++) yield* resumeClient(link, oldest.credential);
        yield* until(() => proxy.open("server").length === 8);
        yield* settled;
        expect(proxy.open("server")).toHaveLength(8);
        expect((yield* Effect.exit(oldest.call(echo.name, { text: "still here" })))._tag).toBe(
          "Failure",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is carried by neither the relay nor pico/relay in the clear, whatever an action answers",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const seen: Array<string> = [];
        const { url } = yield* serve({
          observe: ({ data }) => void seen.push(Buffer.from(data).toString("latin1")),
        });
        const pico = yield* boot(root, (yield* relayProxy(url)).url);
        const passed = yield* tappingTickets;
        const device = yield* pairClient(yield* pico.link);
        const marker = "marker-4d5e6f-answer";
        expect(yield* device.call(echo.name, { text: marker })).toMatchObject({ output: marker });
        expect(device.frames.join("")).toContain(marker);
        expect(seen.length).toBeGreaterThan(2);
        expect(passed.length).toBeGreaterThan(2);
        expect(seen.join("")).not.toContain(marker);
        expect(passed.join("")).not.toContain(marker);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "connects again with what it saved after pico restarts, and after the relay's address changes and changes back",
    () =>
      Effect.gen(function* () {
        const { pico, proxy, root } = yield* paired;
        const link = yield* pico.link;
        const { credential } = yield* Effect.scoped(pair(link));
        yield* pico.stop;
        const again = yield* boot(root, proxy.url);
        yield* until(() => proxy.open("control").length === 1);
        const first = yield* resumeClient(link, credential);
        expect(yield* first.call(echo.name, { text: "restarted" })).toMatchObject({
          output: "restarted",
        });
        const other = yield* relayProxy((yield* serve()).url);
        yield* again.setUrl(other.url);
        yield* until(() => other.open("control").length === 1);
        yield* again.setUrl(proxy.url);
        yield* until(() => proxy.open("control").length === 1);
        const back = yield* resumeClient(link, credential);
        expect(yield* back.call(echo.name, { text: "and back" })).toMatchObject({
          output: "and back",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gets through when its first frame reached pico before pico/devices gave a ticket",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        const gate = yield* pico.probe.shutDevices;
        const phone = yield* Effect.forkChild(pairClient(link));
        yield* gate.reached;
        yield* gate.open;
        const device = yield* Fiber.join(phone);
        expect(yield* device.call(echo.name, { text: "late ticket" })).toMatchObject({
          output: "late ticket",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("leaves nothing for pico/devices to keep when the relay's address changes", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const device = yield* pairClient(yield* pico.link);
      const items = yield* device.subscribe(feed.name, {});
      expect(items).toBeDefined();
      yield* until(() => pico.probe.feeding() === 1);
      const other = yield* relayProxy((yield* serve()).url);
      yield* pico.setUrl(other.url);
      yield* until(() => pico.probe.feeding() === 0);
      yield* until(() => proxy.open("server").length === 0);
    }).pipe(Effect.scoped),
  );

  it.effect("never has the ticket in a log line, nor the link's secret", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      yield* Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        const { secret } = yield* Schema.decodeEffect(OfferLink)(link);
        expect(link).not.toContain("ticket");
        const device = yield* pairClient(link);
        yield* rejection(pair(link));
        yield* pico.revoke(device.credential.deviceId);
        const logged = lines.join("\n");
        expect(logged).toContain("pico/relay is connected to");
        for (const kept of [secret, device.credential.token, "ticket="])
          expect(logged).not.toContain(kept);
      }).pipe(Effect.provide(linesInto(lines)));
    }).pipe(Effect.scoped),
  );
});
