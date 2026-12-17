import { describe, expect, it } from "vitest";
import * as Result from "effect/Result";
import { type Keychain, storedEndpoint, storeEndpoint } from "@usepico/mobile/app";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

const keychain = (items: Record<string, string> = {}): Keychain & { items: typeof items } => ({
  items,
  getItem: (key) => items[key] ?? null,
  setItem: (key, value) => {
    items[key] = value;
  },
});

describe("the stored endpoint", () => {
  it("reads back the endpoint stored last, from one key", () => {
    const store = keychain();
    expect(storedEndpoint(store)).toStrictEqual(Result.succeed(undefined));
    expect(storeEndpoint(store, { port: 1, token })).toStrictEqual(Result.succeed(undefined));
    storeEndpoint(store, { port: 2, token });
    expect(storedEndpoint(store)).toStrictEqual(Result.succeed({ port: 2, token }));
    expect(Object.keys(store.items)).toHaveLength(1);
  });

  it.each([
    ["no JSON", "port=1"],
    ["no endpoint", JSON.stringify({ port: 0, token })],
    ["a bad token", JSON.stringify({ port: 1, token: "short" })],
  ])("counts a stored value of %s as none", (_, value) => {
    const store = keychain();
    storeEndpoint(store, { port: 1, token });
    const [key] = Object.keys(store.items);
    if (key === undefined) throw new Error("storeEndpoint stored nothing");
    store.items[key] = value;
    expect(storedEndpoint(store)).toStrictEqual(Result.succeed(undefined));
  });

  it("gives the problem of a keychain that fails to read or write", () => {
    const broken: Keychain = {
      getItem: () => {
        throw new Error("the keychain is locked");
      },
      setItem: () => {
        throw new Error("the keychain is full");
      },
    };
    expect(storedEndpoint(broken)).toStrictEqual(Result.fail("the keychain is locked"));
    expect(storeEndpoint(broken, { port: 1, token })).toStrictEqual(
      Result.fail("the keychain is full"),
    );
  });
});
