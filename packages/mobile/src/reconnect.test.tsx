// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import { newLinkMayBeNeeded } from "@usepico/mobile/app";
import {
  keychain,
  launched,
  phone,
  root,
  served,
  sha256,
  snapshot,
  stored,
  tabs,
} from "../test/app.tsx";
import { answeringServer } from "../test/server.ts";
import { memorySql } from "../test/sqlite.ts";

// A process that took the port pico/server listened on, until the returned function frees it.
const occupied = async (port: number, status: string) => {
  const scope = Scope.makeUnsafe();
  await Effect.runPromise(answeringServer(port, status).pipe(Scope.provide(scope)));
  return () => Effect.runPromise(Scope.close(scope, Exit.void));
};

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

it("keeps the tab it shows across a reconnect, without fetching the device code again, and subscribes to that tab's view on the server that came back", async () => {
  const fetch = { action: "acme/app/device", input: {} };
  const alpha = { action: "acme/alpha/view", input: {} };
  const beta = { action: "acme/beta/view", input: {} };
  const node = {
    t: "Device",
    p: {
      module: { sha256: await sha256(tabs), fetch },
      export: "Tabs",
      props: {
        views: [
          { title: "Alpha", call: alpha },
          { title: "Beta", call: beta },
        ],
      },
    },
  };
  const answers = { [fetch.action]: tabs };
  const first = await served(node, { answers });
  const app = launched(phone(keychain(), first.link).platform);
  await first.shownIn(app, "AlphaBeta");
  app.press("Beta");
  await first.sentUntil(app, beta.action, snapshot("beta's view"), "AlphaBetabeta's view");
  await first.stop();
  await vi.waitFor(() =>
    expect(app.text()).toMatch(/\. Attempting to reconnect\.\.\.AlphaBetabeta's view$/u),
  );
  const again = await served(node, { answers, port: first.endpoint.port });
  await vi.waitFor(() => expect(again.subscriptions).toStrictEqual([root, beta]), {
    timeout: 5000,
  });
  await again.sentUntil(app, beta.action, snapshot("beta again"), "AlphaBetabeta again");
  expect(again.calls).toStrictEqual([]);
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

// A socket that never opens, as one to a port whose process never answers the upgrade.
const hanging = (): Socket.WebSocketLike => ({
  readyState: 0,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  close: () => undefined,
  send: () => undefined,
});

it("gives up a hanging attempt and connects at once when it goes to the background and back before it renders", async () => {
  const first = await served("hello");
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
  await first.shownIn(app, "hello");
  await first.stop();
});

it("says a new link may be needed at once when the process on the stored port refuses the token, keeps the stored endpoint, and connects to a new link", async () => {
  const first = await served("hello");
  const store = keychain();
  const { platform, open } = phone(store, first.link);
  const app = launched(platform);
  await first.shownIn(app, "hello");
  await first.stop();
  const free = await occupied(first.endpoint.port, "401 Unauthorized");
  await vi.waitFor(
    () =>
      expect(app.text()).toBe(
        `pico/server is not running: the process on port ${first.endpoint.port} refused the token. Attempting to reconnect...${newLinkMayBeNeeded}hello`,
      ),
    { timeout: 5000 },
  );
  expect(stored(store)).toStrictEqual(first.endpoint);
  const moved = await served("moved");
  open(moved.link);
  await moved.shownIn(app, "moved");
  expect(stored(store)).toStrictEqual(moved.endpoint);
  await moved.stop();
  await free();
});

it("says a new link may be needed once another process has held the stored port for 15 s while pico/server came back on another port, keeps the stored endpoint, and connects to a new link", async () => {
  const first = await served("hello");
  const store = keychain();
  const { platform, open } = phone(store, first.link);
  const app = launched(platform);
  await first.shownIn(app, "hello");
  await first.stop();
  const free = await occupied(first.endpoint.port, "404 Not Found");
  const moved = await served("moved");
  const reconnecting = `cannot reach pico/server on port ${first.endpoint.port}: the websocket did not open, and a plain HTTP request got status 404. Attempting to reconnect...`;
  await vi.waitFor(() => expect(app.text()).toBe(`${reconnecting}hello`), { timeout: 5000 });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.advanceTimersByTime(15_000);
    await vi.waitFor(() => expect(app.text()).toBe(`${reconnecting}${newLinkMayBeNeeded}hello`), {
      timeout: 5000,
    });
  } finally {
    vi.useRealTimers();
  }
  expect(stored(store)).toStrictEqual(first.endpoint);
  open(moved.link);
  await moved.shownIn(app, "moved");
  expect(stored(store)).toStrictEqual(moved.endpoint);
  await moved.stop();
  await free();
});

it("shows what it showed on the last launch under a banner while the stored endpoint is out of reach, a view it showed before when its tab is pressed, and the live views once pico/server is back on its port", async () => {
  const fetch = { action: "acme/app/device", input: {} };
  const alpha = { action: "acme/alpha/view", input: {} };
  const beta = { action: "acme/beta/view", input: {} };
  const node = {
    t: "Device",
    p: {
      module: { sha256: await sha256(tabs), fetch },
      export: "Tabs",
      props: {
        views: [
          { title: "Alpha", call: alpha },
          { title: "Beta", call: beta },
        ],
      },
    },
  };
  const answers = { [fetch.action]: tabs };
  const first = await served(node, { answers });
  const store = keychain();
  const sql = memorySql();
  const before = launched({ ...phone(store, first.link).platform, sql });
  await first.shownIn(before, "AlphaBeta");
  await first.sentUntil(before, alpha.action, snapshot("alpha's view"), "AlphaBetaalpha's view");
  before.press("Beta");
  await first.sentUntil(before, beta.action, snapshot("beta's view"), "AlphaBetabeta's view");
  await vi.waitFor(async () =>
    expect(await sql.rows("SELECT DISTINCT call FROM view_rows ORDER BY call", [])).toStrictEqual(
      [alpha, root, beta].map((call) => ({ call: JSON.stringify(call) })),
    ),
  );
  before.quit();
  await first.stop();
  const app = launched({ ...phone(store).platform, sql });
  // Whether each text the app showed was a notice in place of the app.
  const notices: Array<boolean> = [];
  const observer = new MutationObserver(() =>
    notices.push(app.text() !== "" && app.container.querySelector('[role="status"]') === null),
  );
  observer.observe(app.container, { childList: true, subtree: true, characterData: true });
  await vi.waitFor(() =>
    expect(app.text()).toMatch(/\. Attempting to connect\.\.\.AlphaBetaalpha's view$/u),
  );
  observer.disconnect();
  expect(notices).not.toContain(true);
  app.press("Beta");
  await vi.waitFor(() =>
    expect(app.text()).toMatch(/\. Attempting to connect\.\.\.AlphaBetabeta's view$/u),
  );
  const again = await served(node, { answers, port: first.endpoint.port });
  await again.sentUntil(app, beta.action, snapshot("beta again"), "AlphaBetabeta again");
  await again.stop();
});

it("shows what it showed under a banner when a new link names a pico/server that is out of reach, though it kept nothing before this launch", async () => {
  const first = await served("hello");
  const gone = await served("gone");
  await gone.stop();
  const { platform, open } = phone(keychain(), first.link);
  const app = launched({ ...platform, sql: memorySql() });
  await first.shownIn(app, "hello");
  open(gone.link);
  await vi.waitFor(() => expect(app.text()).toMatch(/\. Attempting to connect\.\.\.hello$/u), {
    timeout: 3000,
  });
  await first.stop();
});
