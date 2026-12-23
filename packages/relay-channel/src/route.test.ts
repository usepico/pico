import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { ConnectionId, routeSecretIn, serverDial, serverIdOf } from "./route.ts";

const routeSecret = new Uint8Array(32).map((_, index) => index);

describe("a route secret", () => {
  it("gives a server id that is the base64url SHA-256 of usepico-relay-route: and the secret", () => {
    const expected = new Bun.CryptoHasher("sha256")
      .update("usepico-relay-route:")
      .update(routeSecret)
      .digest("base64url");
    assert.strictEqual(serverIdOf(routeSecret), expected);
  });

  it("reaches the relay in the Authorization header of a control or data dial, not in its URL", () => {
    const route = { relay: "wss://relay.test", routeSecret };
    const id = serverIdOf(routeSecret);
    const headers = { authorization: "Bearer AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" };
    assert.deepStrictEqual(serverDial(route), {
      url: `wss://relay.test/ws?serverId=${id}&role=server`,
      headers,
    });
    assert.deepStrictEqual(serverDial(route, ConnectionId.make("phone")), {
      url: `wss://relay.test/ws?serverId=${id}&role=server&connectionId=phone`,
      headers,
    });
    assert.deepStrictEqual(routeSecretIn(headers.authorization), Option.some(routeSecret));
  });

  it.each([
    ["no header", null],
    ["another scheme", "Basic AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"],
    ["31 bytes", "Bearer AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHg"],
    ["33 bytes", "Bearer AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8g"],
    ["a value that is not base64url", "Bearer A"],
  ])("is not read from %s", (_, header) => {
    assert.deepStrictEqual(routeSecretIn(header), Option.none());
  });
});
