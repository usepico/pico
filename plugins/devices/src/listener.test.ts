import { describe, expect, it, vi } from "@effect/vitest";
import { networkInterfaces } from "node:os";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { boot, booted, pairClient } from "../test/pico.ts";

// Whether a websocket to the URL opens.
const opens = (url: string) =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(url);
        ws.onopen = () => {
          ws.terminate();
          resolve(true);
        };
        ws.onerror = () => resolve(false);
      }),
  );

describe("pico/devices/ticket", { timeout: 20_000 }, () => {
  it.effect(
    "answers a loopback URL that opens one connection, and none for a ticket that was used, one that was made up, or another path",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const url = yield* pico.ticket;
        expect(url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/channel\?ticket=[\w-]{43}$/u);
        expect(yield* opens(url)).toBe(true);
        expect(yield* opens(url)).toBe(false);
        expect(yield* opens(url.replace(/ticket=.$/u, "ticket=x"))).toBe(false);
        expect(yield* opens(url.replace(/ticket=.*$/u, "ticket="))).toBe(false);
        expect(yield* opens(`${url.split("/channel")[0]}/channel`)).toBe(false);
        expect(yield* opens((yield* pico.ticket).replace("/channel", "/other"))).toBe(false);
        expect(yield* opens(yield* pico.ticket)).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a ticket asked for in a plugin's handler of pico/kernel/started, and pairs a device over its connection",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const pico = yield* boot(root, undefined, { ticketAtStart: true });
        yield* pairClient(pico, yield* pico.link);
        expect(yield* pico.devices).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("answers a ticket that works for 10 seconds, and not for a connection after them", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const url = yield* pico.ticket;
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10_001 });
      try {
        expect(yield* opens(url)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
      const fresh = yield* pico.ticket;
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 9_000 });
      try {
        expect(yield* opens(fresh)).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    }).pipe(Effect.scoped),
  );
});

describe("pico/devices's listener", { timeout: 20_000 }, () => {
  it.effect(
    "starts with the first ticket, and takes no connection that is not from this machine",
    () =>
      Effect.gen(function* () {
        const listened: Array<string | undefined> = [];
        const { serve } = Bun;
        Bun.serve = ((options: Parameters<typeof serve>[0]) => {
          listened.push(options.hostname);
          return serve(options);
        }) as typeof serve;
        try {
          const { pico } = yield* booted;
          const before = listened.length;
          const url = yield* pico.ticket;
          yield* pico.ticket;
          expect(listened.slice(before)).toStrictEqual(["127.0.0.1"]);
          const port = new URL(url).port;
          const others = Object.values(networkInterfaces())
            .flatMap((each) => each ?? [])
            .filter(({ internal, family }) => !internal && family === "IPv4");
          for (const { address } of others)
            expect(
              yield* opens(`ws://${address}:${port}/channel?ticket=${url.split("=")[1]}`),
            ).toBe(false);
        } finally {
          Bun.serve = serve;
        }
      }).pipe(Effect.scoped),
  );
});
