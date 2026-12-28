import { describe, expect, it, vi } from "@effect/vitest";
import { keychainOver } from "./keychain.ts";

describe("the keychain of pico/settings", () => {
  it("keeps a Windows credential on this computer", async () => {
    const set = vi.fn(() => Promise.resolve());
    await keychainOver({ set } as never).set("pico-secrets-0", "me/linear/token", "lin_test_4711");
    expect(set).toHaveBeenCalledWith({
      service: "pico-secrets-0",
      name: "me/linear/token",
      value: "lin_test_4711",
      persist: "local",
    });
  });
});
