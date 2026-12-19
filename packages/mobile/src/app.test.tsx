// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { notConnected, storeEndpoint } from "@usepico/mobile/app";
import { connected, keychain, launched, phone, served, stored } from "../test/app.tsx";
import { failing, refused } from "../test/sockets.ts";

it("says it is not connected and how to connect when it opens with no link and nothing stored", async () => {
  const app = launched(phone(keychain()).platform);
  await vi.waitFor(() => expect(app.text()).toBe(notConnected));
  expect(notConnected).toContain("pico-next://connect?port=<port>&token=<token>");
});

it("connects to the endpoint a link names, says so, stores it, and connects to it again on the next launch without a link", async () => {
  const server = await served();
  const store = keychain();
  const first = launched(phone(store, server.link).platform);
  await server.connectedIn(first);
  expect(stored(store)).toStrictEqual(server.endpoint);
  first.quit();
  const before = server.initialized();
  const second = launched(phone(store).platform);
  await server.connectedIn(second);
  expect(server.initialized()).toBe(before + 1);
  await server.stop();
});

it("connects to a second link's endpoint while it runs, and keeps the stored endpoint when a link is refused, saying why", async () => {
  const one = await served();
  const two = await served();
  const store = keychain();
  const { platform, open } = phone(store, one.link);
  const app = launched(platform);
  await one.connectedIn(app);
  open(two.link);
  await vi.waitFor(() => expect(two.initialized()).toBe(1));
  await two.connectedIn(app);
  expect(stored(store)).toStrictEqual(two.endpoint);
  open("pico-next://connect?port=1&token=short");
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      `Refused the link: token: expected the 43 base64url characters of a token${connected}`,
    ),
  );
  expect(stored(store)).toStrictEqual(two.endpoint);
  open(one.link);
  await one.connectedIn(app);
  expect(stored(store)).toStrictEqual(one.endpoint);
  await one.stop();
  await two.stop();
});

it("keeps the endpoint of a link heard while it opened when the link it opened with comes later", async () => {
  const one = await served();
  const two = await served();
  const store = keychain();
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, open, listening } = phone(store, initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  open(two.link);
  await two.connectedIn(app);
  resolve(one.link);
  // The app heard the link it opened with before this await returns.
  await initial;
  expect(stored(store)).toStrictEqual(two.endpoint);
  await two.connectedIn(app);
  expect(one.initialized()).toBe(0);
  await one.stop();
  await two.stop();
});

it("keeps saying why a link heard while it opened was refused when the link it opened with connects later", async () => {
  const one = await served();
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, open, listening } = phone(keychain(), initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  open("pico-next://pair");
  const refusal =
    "Refused the link: it is not a link of the form pico-next://connect?port=<port>&token=<token>";
  await vi.waitFor(() => expect(app.text()).toBe(refusal));
  resolve(one.link);
  await one.connectedIn(app, refusal);
  await one.stop();
});

it("stores nothing from the link it opened with when that link comes after it quit", async () => {
  const one = await served();
  const store = keychain();
  const { promise: initial, resolve } = Promise.withResolvers<string | null>();
  const { platform, listening } = phone(store, initial);
  const app = launched(platform);
  await vi.waitFor(() => expect(listening()).toBe(true));
  app.quit();
  resolve(one.link);
  await initial;
  expect(stored(store)).toBeUndefined();
  await one.stop();
});

it("says why a refused link was refused, then connects to the stored endpoint", async () => {
  const server = await served();
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  const app = launched(phone(store, "pico-next://pair").platform);
  await server.connectedIn(
    app,
    "Refused the link: it is not a link of the form pico-next://connect?port=<port>&token=<token>",
  );
  expect(stored(store)).toStrictEqual(server.endpoint);
  await server.stop();
});

it("says why it cannot read the link it opened with, then connects to the stored endpoint", async () => {
  const server = await served();
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  const app = launched({
    ...phone(store).platform,
    initialUrl: () => Promise.reject(new Error("no activity")),
  });
  await server.connectedIn(app, "Cannot read the link the app opened with: no activity");
  await server.stop();
});

it("says why it cannot read the stored endpoint, and how to connect", async () => {
  const app = launched(phone(keychain({ read: "the keychain is locked" })).platform);
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      "Cannot read the stored endpoint from the keychain: the keychain is locked" + notConnected,
    ),
  );
});

it("connects to a link's endpoint that the keychain cannot save, saying the next launch needs the link again", async () => {
  const server = await served();
  const app = launched(phone(keychain({ write: "the keychain is locked" }), server.link).platform);
  await server.connectedIn(
    app,
    "Cannot save the endpoint to the keychain, so the next launch needs the link again: the keychain is locked",
  );
  await server.stop();
});

// The websocket of React Native on iOS fails this way when nothing listens on the port.
it("says nothing listens on the stored endpoint's port when the phone's websocket says so", async () => {
  const server = await served();
  const store = keychain();
  storeEndpoint(store, server.endpoint);
  await server.stop();
  const app = launched(phone(store, null, failing("error", refused)).platform);
  await vi.waitFor(() =>
    expect(app.text()).toBe(
      `pico/server is not running: nothing listens on port ${server.endpoint.port}. Attempting to connect...`,
    ),
  );
});
