// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { NotRunning } from "@usepico/server/protocol";
import { newLinkMayBeNeeded } from "@usepico/mobile/app";
import { keychain, launched, phone, root, served, stored } from "../test/app.tsx";
import { refusingServer } from "../test/server.ts";

it("connects again to the stored endpoint without a new link once pico/server is back on its port, keeping what it showed until then", async () => {
  const first = await served("hello");
  const store = keychain();
  const app = launched(phone(store, first.link).platform);
  await first.shownIn(app, "hello");
  await first.stop();
  await vi.waitFor(() => expect(app.text()).toMatch(/\. Attempting to reconnect\.\.\.hello$/u));
  const again = await served("again", { port: first.endpoint.port });
  await vi.waitFor(() => expect(app.text()).toBe("hello"), { timeout: 5000 });
  await again.shownIn(app, "again");
  expect(stored(store)).toStrictEqual(first.endpoint);
  await again.stop();
});

it("connects once it comes to the front when it opens in the background, and again after it lost the connection there", async () => {
  const first = await served("hello");
  const { platform, front, listening } = phone(keychain(), first.link);
  front(false);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  front(true);
  await first.shownIn(app, "hello");
  front(false);
  await first.stop();
  await vi.waitFor(() => expect(app.text()).toMatch(/\. Attempting to reconnect\.\.\.hello$/u));
  const again = await served("again", { port: first.endpoint.port });
  front(true);
  await again.shownIn(app, "again");
  expect(again.subscriptions).toStrictEqual([root]);
  await again.stop();
});

it("says a new link may be needed when the process on the stored port refuses the token, keeps the stored endpoint, and connects to a new link", async () => {
  const first = await served("hello");
  const store = keychain();
  const { platform, open } = phone(store, first.link);
  const app = launched(platform);
  await first.shownIn(app, "hello");
  await first.stop();
  const scope = Scope.makeUnsafe();
  await Effect.runPromise(refusingServer(first.endpoint.port).pipe(Scope.provide(scope)));
  const refused = new NotRunning({
    reason: { _tag: "TokenRefused", port: first.endpoint.port },
  }).message;
  await vi.waitFor(
    () =>
      expect(app.text()).toBe(`${refused}. Attempting to reconnect...${newLinkMayBeNeeded}hello`),
    { timeout: 5000 },
  );
  expect(stored(store)).toStrictEqual(first.endpoint);
  const moved = await served("moved");
  open(moved.link);
  await moved.shownIn(app, "moved");
  expect(stored(store)).toStrictEqual(moved.endpoint);
  await moved.stop();
  await Effect.runPromise(Scope.close(scope, Exit.void));
});
