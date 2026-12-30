import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { tempDir } from "@usepico/kernel/testing";
import { type Device, DevicesApi, OfferLink } from "@usepico/devices/api";
import { filesIn } from "../test/files.ts";
import {
  boot,
  booted,
  pair,
  pairAndLeave,
  pairClient,
  rejection,
  resume,
  resumeClient,
} from "../test/pico.ts";
import { holdingHashes } from "../test/hashes.ts";
import { ProbeApi } from "../test/probe.ts";
import { settled } from "../test/time.ts";

const { echo } = ProbeApi.actions;

describe("a paired phone's credential", { timeout: 20_000 }, () => {
  it.effect(
    "lets it in again, also after pico restarts under the same host id and key, moves lastSeenAt on, and is kept as a hash only",
    () =>
      Effect.gen(function* () {
        const { pico, root } = yield* booted;
        const link = yield* pico.link;
        const { credential } = yield* pair(pico, link);
        yield* TestClock.adjust("1 seconds");
        expect((yield* resume(pico, link, credential)).reply).toStrictEqual({ _tag: "Accepted" });
        const device = { id: credential.deviceId, name: "phone", pairedAt: 0 };
        expect(yield* pico.devices).toStrictEqual([{ ...device, lastSeenAt: 1000 }]);
        yield* pico.stop;
        const again = yield* boot(root);
        const known = Schema.decodeEffect(OfferLink);
        const { secret: _first, ...before } = yield* known(link);
        const { secret: _second, ...after } = yield* known(yield* again.link);
        expect(after).toStrictEqual(before);
        yield* TestClock.adjust("1 seconds");
        const phone = yield* resumeClient(again, link, credential);
        expect(yield* phone.call(echo.name, { text: "back" })).toMatchObject({ output: "back" });
        expect(yield* again.devices).toStrictEqual([{ ...device, lastSeenAt: 2000 }]);
        const files = yield* filesIn(`${root}/devices`);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(["identity.json", "devices.db"]));
        expect(Object.values(files).join("")).toContain(credential.deviceId);
        expect(Object.values(files).join("")).not.toContain(credential.token);
      }).pipe(Effect.scoped),
  );

  it.effect("is rejected as unknown when the token is another's, and leaves lastSeenAt alone", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const link = yield* pico.link;
      const { credential } = yield* pair(pico, link);
      const other = yield* pair(pico, yield* pico.link, "other");
      yield* TestClock.adjust("1 seconds");
      const { token } = other.credential;
      expect(yield* rejection(resume(pico, link, { ...credential, token }))).toBe("unknown");
      expect(yield* pico.devices).toMatchObject([
        { name: "phone", lastSeenAt: 0 },
        { name: "other", lastSeenAt: 0 },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/devices/revoke", { timeout: 20_000 }, () => {
  it.effect(
    "ends each of the phone's connections and leaves another phone's open, rejects the phone as revoked from then on, and does nothing the second time",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const one = yield* pairClient(pico, link);
        const two = yield* resumeClient(pico, link, one.credential);
        const other = yield* pairClient(pico, yield* pico.link, "other");
        const call = { text: "hi" };
        for (const phone of [one, two, other]) yield* phone.call(echo.name, call);
        for (let times = 0; times < 2; times++) {
          expect(yield* pico.revoke(one.credential.deviceId)).toBeNull();
          for (const phone of [one, two])
            expect((yield* Effect.flip(phone.call(echo.name, call)))._tag).toBe("Disconnected");
          expect((yield* other.call(echo.name, call))._tag).toBe("Success");
          expect(yield* rejection(resume(pico, link, one.credential))).toBe("revoked");
          expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["other"]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "voids the link that is not used yet, which the phone may have made, and leaves a later one when it does nothing",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const phone = yield* pairClient(pico, yield* pico.link);
        const { deviceId } = phone.credential;
        const made = yield* phone.call(DevicesApi.actions.offer.name, {});
        if (made._tag === "Failure") return yield* Effect.die(made.message);
        const { link } = yield* Effect.orDie(
          Schema.decodeUnknownEffect(DevicesApi.actions.offer.output)(made.output),
        );
        yield* pico.revoke(deviceId);
        expect(yield* rejection(pair(pico, link))).toBe("unknown");
        expect(yield* pico.devices).toStrictEqual([]);
        const later = yield* pico.link;
        yield* pico.revoke(deviceId);
        yield* pair(pico, later);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the connection of a phone that revokes itself, removes the phone, and voids the link that is not used yet",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const phone = yield* pairClient(pico, link);
        const { deviceId: id } = phone.credential;
        const unused = yield* pico.link;
        yield* Effect.exit(phone.call(DevicesApi.actions.revoke.name, { id }));
        expect(yield* pico.devices).toStrictEqual([]);
        expect((yield* Effect.flip(phone.call(echo.name, { text: "hi" })))._tag).toBe(
          "Disconnected",
        );
        expect(yield* rejection(resume(pico, link, phone.credential))).toBe("revoked");
        expect(yield* rejection(pair(pico, unused))).toBe("unknown");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the connection of a phone whose token is still being checked, and never serves it",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const credential = yield* pairAndLeave(pico, link);
        const gate = yield* holdingHashes;
        const phone = yield* Effect.forkChild(
          Effect.flatMap(resumeClient(pico, link, credential), (client) =>
            client.call(echo.name, { text: "served" }),
          ),
        );
        yield* gate.reached;
        yield* pico.revoke(credential.deviceId);
        expect(Exit.isFailure(yield* Fiber.await(phone))).toBe(true);
        yield* gate.open;
        yield* settled;
        expect(pico.probe.echoed).toStrictEqual([]);
        expect(yield* rejection(resume(pico, link, credential))).toBe("revoked");
      }).pipe(Effect.scoped),
  );

  it.effect("never serves a phone it revokes before pico/server takes its connection", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const link = yield* pico.link;
      const credential = yield* pairAndLeave(pico, link);
      const gate = yield* pico.probe.shut;
      const phone = yield* Effect.forkChild(
        Effect.flatMap(resumeClient(pico, link, credential), (client) =>
          client.call(echo.name, { text: "served" }),
        ),
      );
      yield* gate.reached;
      yield* pico.revoke(credential.deviceId);
      yield* gate.open;
      expect(Exit.isFailure(yield* Fiber.await(phone))).toBe(true);
      expect(pico.probe.echoed).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/devices/watch", { timeout: 20_000 }, () => {
  it.effect(
    "first answers the paired phones, then the whole list once for each phone that pairs or is revoked, and nothing for a phone that connects again, a link that is made or a revoke that changes nothing",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const { credential: one } = yield* pair(pico, link, "one");
        const lists = yield* Queue.unbounded<ReadonlyArray<Device>>();
        yield* Effect.forkScoped(
          Stream.runForEach(yield* pico.watch, (list) => Queue.offer(lists, list)),
        );
        const next = Effect.map(Queue.take(lists), (list) =>
          list.map(({ id, name, pairedAt }) => ({ id, name, pairedAt })),
        );
        const first = { id: one.deviceId, name: "one", pairedAt: 0 };
        expect(yield* next).toStrictEqual([first]);

        yield* TestClock.adjust("1 seconds");
        yield* resume(pico, link, one);
        yield* pico.revoke("01KDVDP000000000000000000Z");
        const { credential: two } = yield* pair(pico, yield* pico.link, "two");
        const second = { id: two.deviceId, name: "two", pairedAt: 1000 };
        expect(yield* next).toStrictEqual([first, second]);

        yield* pico.revoke(one.deviceId);
        expect(yield* next).toStrictEqual([second]);
        yield* pico.revoke(one.deviceId);
        yield* settled;
        expect(yield* Queue.size(lists)).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect("answers also while no transport adds a route", () =>
    Effect.gen(function* () {
      const pico = yield* boot(yield* tempDir, []);
      expect(yield* Stream.runHead(yield* pico.watch)).toStrictEqual(Option.some([]));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a reader that fell behind once for each phone that paired or was revoked, also when the lists are equal",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const next = yield* Stream.toPull(yield* pico.watch);
        expect(yield* next).toStrictEqual([[]]);
        for (let times = 0; times < 2; times++) {
          const { credential } = yield* pair(pico, yield* pico.link);
          yield* pico.revoke(credential.deviceId);
        }
        const lists: Array<ReadonlyArray<Device>> = [];
        yield* next.pipe(
          Effect.tap((some) => Effect.sync(() => lists.push(...some))),
          Effect.forever,
          Effect.forkScoped,
        );
        yield* settled;
        expect(lists).toHaveLength(4);
        expect(lists.slice(-2)).toStrictEqual([[], []]);
      }).pipe(Effect.scoped),
  );
});
