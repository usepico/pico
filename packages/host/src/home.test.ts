import { describe, expect, it } from "@effect/vitest";
import * as Host from "@usepico/host";

describe("Host.dataDir", () => {
  it("is data/<package> under the home", () => {
    expect(Host.dataDir("/home/ada/.pico-next", "@usepico/server")).toBe(
      "/home/ada/.pico-next/data/@usepico/server",
    );
  });
});
