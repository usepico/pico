import { describe, expect, it } from "vitest";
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
    expect(storedEndpoint(store)).toBeUndefined();
    storeEndpoint(store, { port: 1, token });
    storeEndpoint(store, { port: 2, token });
    expect(storedEndpoint(store)).toStrictEqual({ port: 2, token });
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
    expect(storedEndpoint(store)).toBeUndefined();
  });
});
