import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Version, incompatibility } from "@usepico/host/compat";

const running = (kernelApi: string, effect = "4.2.0") => ({ kernelApi, effect });

describe("incompatibility", () => {
  it.each([
    // [the plugin's kernel-api, the host's, whether the host satisfies ^plugin's]
    ["0.1.0", "0.1.0", true],
    ["0.1.0", "0.1.7", true],
    ["0.1.3", "0.1.2", false],
    ["0.1.0", "0.2.0", false],
    ["0.1.0", "1.1.0", false],
    ["0.0.3", "0.0.3", true],
    ["0.0.3", "0.0.4", false],
    ["0.0.3", "0.1.3", false],
    ["1.2.0", "1.2.0", true],
    ["1.2.0", "1.9.0", true],
    ["1.2.5", "1.3.0", true],
    ["1.2.5", "1.2.4", false],
    ["1.2.0", "1.1.9", false],
    ["1.0.0", "2.0.0", false],
    ["2.0.0", "1.9.9", false],
    ["0.1.0", "0.1.0-alpha", false],
    ["0.1.0", "0.1.1-alpha", false],
    ["0.1.0-alpha", "0.1.0", true],
    ["0.1.0-alpha", "0.1.0-beta", true],
    ["0.1.0", "0.1.0+build.7", true],
  ] as const)(
    "a plugin built for @usepico/kernel-api %s on a host with %s: compatible %s",
    (built, host, compatible) => {
      expect(incompatibility({ kernelApi: built, effect: "4.2.0" }, running(host))).toBe(
        compatible
          ? undefined
          : `it requires @usepico/kernel-api ^${built}, but this pico has ${host}`,
      );
    },
  );

  it.each([
    ["4.1.7", "4.2.0", true],
    ["4.2.1", "4.2.0", true],
    ["4.0.0-beta.3", "4.2.0", true],
    ["3.19.0", "4.2.0", false],
    ["5.0.0", "4.2.0", false],
  ] as const)(
    "a plugin built with effect %s on a host with effect %s: compatible %s",
    (built, host, compatible) => {
      expect(incompatibility({ kernelApi: "0.1.0", effect: built }, running("0.1.0", host))).toBe(
        compatible
          ? undefined
          : `it was built with effect ${built}, but this pico has effect ${host}; the major versions must match`,
      );
    },
  );

  it.each([
    ["0.1.0", true],
    ["10.20.30", true],
    ["4.0.0-beta.3", true],
    ["1.0.0-x-y.0", true],
    ["1.0.0-alpha+build.7", true],
    ["0.1.0+build.7", true],
    ["0.1.0-", false],
    ["0.1.0-alpha..1", false],
    ["0.1.0-01", false],
    ["00.1.0", false],
    ["0.01.0", false],
    ["1.2", false],
    ["v1.2.3", false],
    ["1.2.3+", false],
  ] as const)("%s is a semver version: %s", (version, valid) => {
    expect(Schema.is(Version)(version)).toBe(valid);
  });
});
