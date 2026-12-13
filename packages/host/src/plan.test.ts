import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/kernel-api";
import type { HostPlugin } from "@pico/host";
import { planOf } from "@pico/host/plan";

const greeter = Plugin.define(Plugin.api("test/greeter", {}), {
  settings: Schema.Struct({ greeting: Schema.optionalKey(Schema.String) }),
  setup: () => Effect.void,
});
const plain = Plugin.define(Plugin.api("test/plain", {}), { setup: () => Effect.void });
const shy = Plugin.define(Plugin.api("test/shy", {}), {
  defaultEnabled: false,
  setup: () => Effect.void,
});

const plugins: ReadonlyArray<HostPlugin> = [
  { package: "@test/greeter", definition: greeter },
  { package: "@test/plain", definition: plain },
  { package: "@test/shy", definition: shy },
];

type Tables = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

const planFor = (tables: Tables, unknownKeys: ReadonlyArray<string> = []) => {
  const plan = planOf({ plugins: new Map(Object.entries(tables)), unknownKeys }, plugins);
  return {
    decisions: Object.fromEntries(
      plan.plugins.map(({ plugin, decision }) => [plugin.package, decision]),
    ),
    warnings: plan.warnings,
  };
};

const start = (settings: unknown) => ({ _tag: "Start", settings });
const off = (reason: string) => ({ _tag: "Off", reason });

describe("planOf", () => {
  it("starts each plugin enabled by default with its settings decoded from an empty table when pico.toml is empty", () => {
    expect(planFor({})).toStrictEqual({
      decisions: {
        "@test/greeter": start({}),
        "@test/plain": start({}),
        "@test/shy": off("off by default"),
      },
      warnings: [],
    });
  });

  it("starts a plugin with the settings its table holds besides enabled", () => {
    expect(
      planFor({ "@test/greeter": { enabled: true, greeting: "hi" } }).decisions["@test/greeter"],
    ).toStrictEqual(start({ greeting: "hi" }));
  });

  it("lets enabled = true start a plugin that is off by default, and enabled = false stop one that is on", () => {
    expect(
      planFor({ "@test/shy": { enabled: true }, "@test/plain": { enabled: false } }).decisions,
    ).toStrictEqual({
      "@test/greeter": start({}),
      "@test/plain": off("disabled in pico.toml"),
      "@test/shy": start({}),
    });
  });

  it("does not decode the settings of a plugin its table disables", () => {
    expect(
      planFor({ "@test/greeter": { enabled: false, greeting: 3 } }).decisions["@test/greeter"],
    ).toStrictEqual(off("disabled in pico.toml"));
  });

  it("turns off a plugin whose table fails its settings schema, naming every bad key", () => {
    expect(
      planFor({ "@test/greeter": { greeting: 3, loud: true } }).decisions["@test/greeter"],
    ).toStrictEqual(
      off("bad settings: loud: Expected no excess property; greeting: Expected string"),
    );
  });

  it("turns off a plugin without settings whose table sets any key besides enabled", () => {
    expect(
      planFor({ "@test/plain": { enabled: true, loud: true, quiet: false } }).decisions[
        "@test/plain"
      ],
    ).toStrictEqual(off("bad settings: it takes no settings, and its table sets loud, quiet"));
  });

  it("turns off a plugin whose enabled is not a boolean", () => {
    expect(planFor({ "@test/shy": { enabled: "yes" } }).decisions["@test/shy"]).toStrictEqual(
      off("bad settings: enabled: Expected boolean"),
    );
  });

  it("warns about tables that match no plugin, then unknown top-level keys, each in the order pico.toml lists them", () => {
    expect(
      planFor({ "@acme/b": {}, "@test/plain": {}, "@acme/a": {} }, ["zeta", "alpha"]).warnings,
    ).toStrictEqual([
      '[plugins."@acme/b"] matches no plugin',
      '[plugins."@acme/a"] matches no plugin',
      "pico.toml: unknown key zeta",
      "pico.toml: unknown key alpha",
    ]);
  });
});
