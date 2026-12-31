import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { DevicesApi } from "@usepico/devices/api";
import { tempDir } from "@usepico/kernel/testing";
import { Plugin } from "@usepico/kernel-api";
import { serve } from "@usepico/relay-service/local";
import { ServerApi } from "@usepico/server/api";
import { connectOver } from "@usepico/server/testing";
import { secretsIn } from "../test/files.ts";
import { boot, pair, paired, pairClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { scriptedRelay } from "../test/scripted-relay.ts";
import { settled, until } from "../test/time.ts";

const { echo, feed, noise, zeros } = ProbeApi.actions;
const success = (output: unknown) => ({ _tag: "Success", output });

describe("a paired phone", { timeout: 20_000 }, () => {
  it.effect(
    "gets the answer to a call, an answer larger than 1 MiB whole, and each item of a subscription as it is published",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const phone = yield* pairClient(yield* pico.link);
        expect(yield* phone.call(echo.name, { text: "hi" })).toStrictEqual(success("hi"));
        const large = yield* phone.call(noise.name, { bytes: 1.5 * 1024 * 1024 });
        expect(large._tag === "Success" && large.output === pico.probe.texts[0]).toBe(true);
        const items = yield* phone.subscribe(feed.name, {});
        const first = yield* Effect.forkChild(Stream.runCollect(Stream.take(items, 1)));
        yield* pico.probe.publish("one");
        expect(yield* Fiber.join(first)).toStrictEqual(["one"]);
        yield* pico.probe.publish("two");
        expect(yield* Stream.runCollect(Stream.take(items, 1))).toStrictEqual(["two"]);
      }).pipe(Effect.scoped),
  );

  it.effect("gets only its own answers while another phone calls too", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const first = yield* pairClient(yield* pico.link, "first");
      const second = yield* pairClient(yield* pico.link, "second");
      const texts = (name: string) => Array.from({ length: 50 }, (_, at) => `${name} ${at}`);
      const calls = (phone: typeof first, name: string) =>
        Effect.forEach(texts(name), (text) => phone.call(echo.name, { text }), {
          concurrency: "unbounded",
        });
      const [ofFirst, ofSecond] = yield* Effect.all(
        [calls(first, "first"), calls(second, "second")],
        { concurrency: 2 },
      );
      expect(ofFirst).toStrictEqual(texts("first").map(success));
      expect(ofSecond).toStrictEqual(texts("second").map(success));
      expect(first.frames.join("")).not.toContain("second");
      expect(second.frames.join("")).not.toContain("first");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gets pico/server's token in no frame, whichever action of pico/devices and pico/server it calls",
    () =>
      Effect.gen(function* () {
        const { pico, root } = yield* paired;
        const phone = yield* pairClient(yield* pico.link);
        const { serverToken } = yield* secretsIn(root);
        expect(serverToken).toMatch(/^[\w-]{43}$/u);
        for (const action of [
          DevicesApi.actions.offer,
          DevicesApi.actions.devices,
          ServerApi.actions.ticket,
        ])
          expect((yield* phone.call(action.name, {}))._tag).toBe("Success");
        const received = phone.frames.join("");
        expect(received).toContain("usepico://pair");
        expect(received).toContain("ticket=");
        expect(received).not.toContain(serverToken);
      }).pipe(Effect.scoped),
  );

  it.effect("gets the answer to a call it made before pico/server took its connection", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const link = yield* pico.link;
      const gate = yield* pico.probe.shut;
      const { socket } = yield* pair(link);
      const sent = yield* Effect.forkChild(
        Effect.flatMap(connectOver(socket), (phone) => phone.call(echo.name, { text: "early" })),
      );
      yield* gate.reached;
      yield* settled;
      expect(pico.probe.echoed).toStrictEqual([]);
      yield* gate.open;
      expect(yield* Fiber.join(sent)).toStrictEqual(success("early"));
    }).pipe(Effect.scoped),
  );

  it.effect("is connected to pico/server without an offer of compression", () =>
    Effect.gen(function* () {
      const listener = yield* scriptedRelay;
      const picoServer = Plugin.define(ServerApi, {
        setup: () =>
          Effect.succeed({ ticket: { run: () => Effect.succeed({ url: listener.url }) } }),
      });
      const { url } = yield* serve();
      const pico = yield* boot(yield* tempDir, url, picoServer);
      yield* pair(yield* pico.link);
      yield* until(() => listener.dials() === 1);
      expect(listener.extensions).toStrictEqual([null]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is cut off when an answer is too large to send, instead of waiting for it forever",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const phone = yield* pairClient(yield* pico.link);
        const error = yield* Effect.flip(phone.call(zeros.name, { length: 64 * 1024 * 1024 }));
        expect(error._tag).toBe("Disconnected");
      }).pipe(Effect.scoped),
  );
});
