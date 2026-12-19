// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import { newLinkMayBeNeeded } from "@usepico/mobile/app";
import { keychain, launched, phone, served, stored } from "../test/app.tsx";
import { answeringServer } from "../test/server.ts";

// A process that took the port pico/server listened on, until the returned function frees it.
const occupied = async (port: number, status: string) => {
  const scope = Scope.makeUnsafe();
  await Effect.runPromise(answeringServer(port, status).pipe(Scope.provide(scope)));
  return () => Effect.runPromise(Scope.close(scope, Exit.void));
};

it("says it lost the connection and attempts to reconnect, and connects again to the stored endpoint without a new link once pico/server is back on its port", async () => {
  const first = await served();
  const store = keychain();
  const app = launched(phone(store, first.link).platform);
  await first.connectedIn(app);
  await first.stop();
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "lost the connection to pico/server: its websocket closed. Attempting to reconnect...",
    ),
  );
  const again = await served(first.endpoint.port);
  await again.connectedIn(app);
  expect(again.initialized()).toBe(1);
  expect(stored(store)).toStrictEqual(first.endpoint);
  await again.stop();
});

it("connects once it comes to the front when it opens in the background, and again after it lost the connection there", async () => {
  const first = await served();
  const { platform, front, listening } = phone(keychain(), first.link);
  front(false);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  front(true);
  await first.connectedIn(app);
  front(false);
  await first.stop();
  await vi.waitFor(() => expect(app.text()).toMatch(/\. Attempting to reconnect\.\.\.$/u));
  const again = await served(first.endpoint.port);
  front(true);
  await again.connectedIn(app);
  await again.stop();
});

// A socket that never opens, as one to a port whose process never answers the upgrade.
const hanging = (): Socket.WebSocketLike => ({
  readyState: 0,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  close: () => undefined,
  send: () => undefined,
});

it("gives up a hanging attempt and connects at once when it goes to the background and back before it renders", async () => {
  const first = await served();
  let opens = 0;
  const { platform, front } = phone(keychain(), first.link, (url) => {
    opens += 1;
    return opens === 1 ? hanging() : new WebSocket(url);
  });
  const app = launched(platform);
  await vi.waitFor(() => expect(opens).toBe(1));
  front(false);
  front(true);
  await vi.waitFor(() => expect(opens).toBe(2), { timeout: 2000 });
  await first.connectedIn(app);
  await first.stop();
});

it("says a new link may be needed at once when the process on the stored port refuses the token, keeps the stored endpoint, and connects to a new link", async () => {
  const first = await served();
  const store = keychain();
  const { platform, open } = phone(store, first.link);
  const app = launched(platform);
  await first.connectedIn(app);
  await first.stop();
  const free = await occupied(first.endpoint.port, "401 Unauthorized");
  await vi.waitFor(
    () =>
      expect(app.text()).toBe(
        `pico/server is not running: the process on port ${first.endpoint.port} refused the token. Attempting to reconnect...${newLinkMayBeNeeded}`,
      ),
    { timeout: 5000 },
  );
  expect(stored(store)).toStrictEqual(first.endpoint);
  const moved = await served();
  open(moved.link);
  await moved.connectedIn(app);
  expect(stored(store)).toStrictEqual(moved.endpoint);
  await moved.stop();
  await free();
});

it("says a new link may be needed once another process has held the stored port for 15 s while pico/server came back on another port, keeps the stored endpoint, and connects to a new link", async () => {
  const first = await served();
  const store = keychain();
  const { platform, open } = phone(store, first.link);
  const app = launched(platform);
  await first.connectedIn(app);
  await first.stop();
  const free = await occupied(first.endpoint.port, "404 Not Found");
  const moved = await served();
  const reconnecting = `cannot reach pico/server on port ${first.endpoint.port}: the websocket did not open, and a plain HTTP request got status 404. Attempting to reconnect...`;
  await vi.waitFor(() => expect(app.text()).toBe(reconnecting), { timeout: 5000 });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => expect(app.text()).toBe(`${reconnecting}${newLinkMayBeNeeded}`), {
      timeout: 5000,
    });
  } finally {
    vi.useRealTimers();
  }
  expect(stored(store)).toStrictEqual(first.endpoint);
  open(moved.link);
  await moved.connectedIn(app);
  expect(stored(store)).toStrictEqual(moved.endpoint);
  await moved.stop();
  await free();
});

it("says it attempts to connect, not to reconnect, when a new link names a pico/server that is out of reach", async () => {
  const first = await served();
  const gone = await served();
  await gone.stop();
  const { platform, open } = phone(keychain(), first.link);
  const app = launched(platform);
  await first.connectedIn(app);
  open(gone.link);
  await vi.waitFor(() => expect(app.text()).toMatch(/\. Attempting to connect\.\.\.$/u), {
    timeout: 3000,
  });
  await first.stop();
});
