import { hostname } from "node:os";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { hostIdOf } from "@usepico/device-channel";
import { OfferLink } from "@usepico/devices/api";
import { tempDir } from "@usepico/kernel/testing";
import { computer } from "../test/computer.ts";
import { secretsIn } from "../test/files.ts";
import { boot, booted, pair } from "../test/pico.ts";

describe("pico/devices/host", { timeout: 30_000 }, () => {
  it.live(
    "answers the host id of the key that offer's link holds and the name offer answers, the same after a restart and another for another home, and holds no secret",
    () =>
      Effect.gen(function* () {
        const { pico, root } = yield* booted;
        yield* computer("darwin", "echo Harbor");
        const { hostId, hostName } = yield* pico.host;
        const { link, hostName: offered } = yield* pico.offer;
        const offer = yield* Schema.decodeEffect(OfferLink)(link);
        expect(hostId).toBe(hostIdOf(offer.hostKey));
        expect(hostName).toBe(offered);
        expect(hostName).toBe(`Harbor/${(root.split("/").pop() ?? "").replace(/^\./u, "")}`);
        const secrets = yield* secretsIn(root);
        for (const secret of Object.values(secrets))
          expect(`${hostId} ${hostName}`).not.toContain(secret);
        yield* pico.stop;
        expect((yield* (yield* boot(root)).host).hostId).toBe(hostId);
        expect((yield* (yield* booted).pico.host).hostId).not.toBe(hostId);
      }).pipe(Effect.scoped),
  );

  it.live("answers with no transport, where offer fails", () =>
    Effect.gen(function* () {
      const pico = yield* boot(yield* tempDir, []);
      yield* Effect.flip(pico.offer);
      expect((yield* pico.host).hostId).toMatch(/^[0-9a-f]{64}$/u);
    }).pipe(Effect.scoped),
  );

  it.live("makes no link and leaves the last one valid", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const first = yield* pico.link;
      yield* pico.host;
      yield* pair(pico, first);
    }).pipe(Effect.scoped),
  );

  it.live("answers with the hostname after 5 seconds when scutil hangs, and not a timeout", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      yield* computer("darwin", "/bin/sleep 30");
      expect((yield* pico.host).hostName).toContain(hostname());
    }).pipe(Effect.scoped),
  );
});
