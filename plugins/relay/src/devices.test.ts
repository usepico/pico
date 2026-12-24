import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { OfferLink, RelayApi } from "@usepico/relay/api";
import { filesIn } from "../test/files.ts";
import { boot, pair, paired, pairClient, rejection, resume, resumeClient } from "../test/pico.ts";
import { holdingHashes } from "../test/hashes.ts";
import { ProbeApi } from "../test/probe.ts";
import { settled, until } from "../test/time.ts";

const { echo } = ProbeApi.actions;

describe("a paired phone's credential", { timeout: 20_000 }, () => {
  it.effect(
    "lets it in again, also after pico restarts under the same server id and key, moves lastSeenAt on, and is kept as a hash only",
    () =>
      Effect.gen(function* () {
        const { pico, proxy, root } = yield* paired;
        const link = yield* pico.link;
        const { credential } = yield* pair(link);
        yield* TestClock.adjust("1 seconds");
        expect((yield* resume(link, credential)).reply).toStrictEqual({ _tag: "Accepted" });
        const device = { id: credential.deviceId, name: "phone", pairedAt: 0 };
        expect(yield* pico.devices).toStrictEqual([{ ...device, lastSeenAt: 1000 }]);
        yield* pico.stop;
        const again = yield* boot(root, proxy.url);
        const known = Schema.decodeEffect(OfferLink);
        const { secret: _first, ...before } = yield* known(link);
        const { secret: _second, ...after } = yield* known(yield* again.link);
        expect(after).toStrictEqual(before);
        yield* TestClock.adjust("1 seconds");
        const phone = yield* resumeClient(link, credential);
        expect(yield* phone.call(echo.name, { text: "back" })).toMatchObject({ output: "back" });
        expect(yield* again.devices).toStrictEqual([{ ...device, lastSeenAt: 2000 }]);
        const files = yield* filesIn(`${root}/relay`);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(["identity.json", "relay.db"]));
        expect(Object.values(files).join("")).toContain(credential.deviceId);
        expect(Object.values(files).join("")).not.toContain(credential.token);
      }).pipe(Effect.scoped),
  );

  it.effect("is rejected as unknown when the token is another's, and leaves lastSeenAt alone", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const link = yield* pico.link;
      const { credential } = yield* pair(link);
      const other = yield* pair(yield* pico.link, "other");
      yield* TestClock.adjust("1 seconds");
      const { token } = other.credential;
      expect(yield* rejection(resume(link, { ...credential, token }))).toBe("unknown");
      expect(yield* pico.devices).toMatchObject([
        { name: "phone", lastSeenAt: 0 },
        { name: "other", lastSeenAt: 0 },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/relay/revoke", { timeout: 20_000 }, () => {
  it.effect(
    "ends each of the phone's connections and leaves another phone's open, rejects the phone as revoked from then on, and does nothing the second time",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        const one = yield* pairClient(link);
        const two = yield* resumeClient(link, one.credential);
        const other = yield* pairClient(yield* pico.link, "other");
        const call = { text: "hi" };
        for (const phone of [one, two, other]) yield* phone.call(echo.name, call);
        for (let times = 0; times < 2; times++) {
          expect(yield* pico.revoke(one.credential.deviceId)).toBeNull();
          for (const phone of [one, two])
            expect((yield* Effect.flip(phone.call(echo.name, call)))._tag).toBe("Disconnected");
          expect((yield* other.call(echo.name, call))._tag).toBe("Success");
          expect(yield* rejection(resume(link, one.credential))).toBe("revoked");
          expect((yield* pico.devices).map(({ name }) => name)).toStrictEqual(["other"]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "voids the link that is not used yet, which the phone may have made, and leaves a later one when it does nothing",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const phone = yield* pairClient(yield* pico.link);
        const { deviceId } = phone.credential;
        const made = yield* phone.call(RelayApi.actions.offer.name, {});
        if (made._tag === "Failure") return yield* Effect.die(made.message);
        const { link } = yield* Effect.orDie(
          Schema.decodeUnknownEffect(RelayApi.actions.offer.output)(made.output),
        );
        yield* pico.revoke(deviceId);
        expect(yield* rejection(pair(link))).toBe("unknown");
        expect(yield* pico.devices).toStrictEqual([]);
        const later = yield* pico.link;
        yield* pico.revoke(deviceId);
        yield* pair(later);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the connection of a phone that revokes itself, removes the phone, and voids the link that is not used yet",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const link = yield* pico.link;
        const phone = yield* pairClient(link);
        const { deviceId: id } = phone.credential;
        const unused = yield* pico.link;
        yield* Effect.exit(phone.call(RelayApi.actions.revoke.name, { id }));
        expect(yield* pico.devices).toStrictEqual([]);
        expect((yield* Effect.flip(phone.call(echo.name, { text: "hi" })))._tag).toBe(
          "Disconnected",
        );
        expect(yield* rejection(resume(link, phone.credential))).toBe("revoked");
        expect(yield* rejection(pair(unused))).toBe("unknown");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the connection of a phone whose token is still being checked, and never serves it",
    () =>
      Effect.gen(function* () {
        const { pico, proxy } = yield* paired;
        const link = yield* pico.link;
        const { credential } = yield* Effect.scoped(pair(link));
        yield* until(() => proxy.open("server").length === 0);
        const gate = yield* holdingHashes;
        const phone = yield* Effect.forkChild(
          Effect.flatMap(resumeClient(link, credential), (client) =>
            client.call(echo.name, { text: "served" }),
          ),
        );
        yield* gate.reached;
        yield* pico.revoke(credential.deviceId);
        expect(Exit.isFailure(yield* Fiber.await(phone))).toBe(true);
        yield* gate.open;
        yield* settled;
        expect(pico.probe.echoed).toStrictEqual([]);
        expect(yield* rejection(resume(link, credential))).toBe("revoked");
      }).pipe(Effect.scoped),
  );

  it.effect("never serves a phone it revokes before pico/server takes its connection", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const link = yield* pico.link;
      const { credential } = yield* pair(link);
      const gate = yield* pico.probe.shut;
      const phone = yield* Effect.forkChild(
        Effect.flatMap(resumeClient(link, credential), (client) =>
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
