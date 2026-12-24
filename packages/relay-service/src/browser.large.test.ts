import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { assert, it } from "@effect/vitest";
import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { chromium, webkit } from "playwright";
import type { PhoneInput, PhoneSaw } from "../test/browser-client.ts";
import { startServerEnd } from "../test/server-end.ts";
import { holds } from "../test/wire.ts";
import * as Local from "./local.ts";

const webkitIsInstalled = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.exists(webkit.executablePath());
}).pipe(Effect.provide(BunFileSystem.layer));

const page = Effect.gen(function* () {
  const built = yield* Effect.promise(() =>
    Bun.build({
      entrypoints: [`${import.meta.dirname}/../test/browser-client.ts`],
      target: "browser",
      minify: true,
    }),
  );
  const [bundle] = built.outputs;
  assert(bundle !== undefined);
  const site = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        routes: {
          "/": new Response('<script type="module" src="/phone.js"></script>', {
            headers: { "content-type": "text/html" },
          }),
          "/phone.js": new Response(bundle, { headers: { "content-type": "text/javascript" } }),
        },
      }),
    ),
    (site) => Effect.promise(() => site.stop(true)),
  );
  const engine = (yield* webkitIsInstalled) ? webkit : chromium;
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => engine.launch()),
    (browser) => Effect.promise(() => browser.close()),
  );
  const page = yield* Effect.promise(() => browser.newPage());
  yield* Effect.promise(() => page.goto(site.url.href));
  return page;
});

declare const phone: (input: PhoneInput) => Promise<PhoneSaw>;

it.live(
  "a page in WebKit, or in Chromium where WebKit is not installed, exchanges text and 1 MiB with a server end, unread by the relay",
  () =>
    Effect.gen(function* () {
      const observed: Array<string | Uint8Array> = [];
      const relay = yield* Local.serve({ observe: ({ data }) => observed.push(data) });
      const server = yield* startServerEnd(relay.url);
      const window = yield* page;
      const input = {
        relay: relay.url,
        serverId: server.serverId,
        serverKey: Base64Url.encode(server.serverKey),
        token: "the-phones-credential",
      };
      const saw = yield* Effect.forkScoped(
        Effect.promise(() => window.evaluate((each) => phone(each), input)),
      );

      const accepted = yield* server.accept;
      assert.deepStrictEqual(accepted.auth, {
        _tag: "Resume",
        deviceId: "phone-1",
        token: input.token,
      });
      const socket = yield* accepted.admit({ _tag: "Accepted" });
      const { pull } = yield* socket.reader;
      const { write } = yield* socket.writer;
      const received: Array<string | Uint8Array> = [];
      while (received.length < 2)
        for (const frame of yield* pull) {
          received.push(frame);
          yield* write(frame);
        }

      const { sent, echoed } = yield* Fiber.join(saw);
      const [text, bytes] = received;
      assert.strictEqual(text, "hello");
      assert(bytes instanceof Uint8Array);
      assert.strictEqual(bytes.length, 1024 * 1024);
      assert.strictEqual(new Bun.CryptoHasher("sha256").update(bytes).digest("base64url"), sent);
      assert.deepStrictEqual(echoed, ["hello", sent]);
      assert.isAbove(observed.length, 6);
      assert.isFalse(holds(observed, "hello") || holds(observed, input.token));

      const hungUp = yield* Effect.flip(pull);
      assert.strictEqual(hungUp.reason._tag, "SocketCloseError");
    }).pipe(Effect.provide(BunSocket.layerWebSocketConstructor)),
  60_000,
);
