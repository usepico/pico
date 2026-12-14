import { describe, expect, it } from "@effect/vitest";
import * as Host from "@pico/host";

describe("Host.dataDir", () => {
  it("is data/<package> under the home", () => {
    expect(Host.dataDir("/home/ada/.pico-next", "@pico/plugin-server")).toBe(
      "/home/ada/.pico-next/data/@pico/plugin-server",
    );
  });
});
