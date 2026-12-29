import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import type { HostPlugin } from "@usepico/host";
import { planOf } from "@usepico/host/plan";
import { chosenOff } from "../test/host.ts";

const plain = Plugin.define(Plugin.api("test/plain", {}), { setup: () => Effect.void });
const shy = Plugin.define(Plugin.api("test/shy", {}), {
  defaultEnabled: false,
  setup: () => Effect.void,
});

const plugins: ReadonlyArray<HostPlugin> = [
  { package: "@test/plain", definition: plain },
  { package: "@test/plain-too", definition: plain },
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

const start = { _tag: "Start" };

describe("planOf", () => {
  it("starts each plugin enabled by default when pico.toml is empty", () => {
    expect(planFor({})).toStrictEqual({
      decisions: {
        "@test/plain": start,
        "@test/plain-too": start,
        "@test/shy": chosenOff("off by default"),
      },
      warnings: [],
    });
  });

  it("lets enabled = true start a plugin that is off by default, and enabled = false stop one that is on", () => {
    expect(
      planFor({
        "@test/plain": { enabled: false },
        "@test/plain-too": { enabled: true },
        "@test/shy": { enabled: true },
      }).decisions,
    ).toStrictEqual({
      "@test/plain": chosenOff("disabled in pico.toml"),
      "@test/plain-too": start,
      "@test/shy": start,
    });
  });

  it("starts a plugin whose table has a key besides enabled, and keeps what enabled chooses", () => {
    expect(
      planFor({
        "@test/plain": { url: "wss://x" },
        "@test/plain-too": { enabled: false, url: "wss://x" },
        "@test/shy": { enabled: true, loud: true },
      }).decisions,
    ).toStrictEqual({
      "@test/plain": start,
      "@test/plain-too": chosenOff("disabled in pico.toml"),
      "@test/shy": start,
    });
  });

  it("warns once for each installed plugin whose table has keys besides enabled, naming each key", () => {
    expect(
      planFor({
        "@test/plain": { url: "wss://x" },
        "@test/plain-too": { enabled: true, loud: true, quiet: false },
        "@test/shy": { enabled: false },
        "@acme/gone": { enabled: "true", url: "wss://x" },
      }).warnings,
    ).toStrictEqual([
      '[plugins."@acme/gone"] matches no plugin',
      '[plugins."@test/plain"] unknown key url: a plugin\'s table takes only enabled',
      '[plugins."@test/plain-too"] unknown keys loud, quiet: a plugin\'s table takes only enabled',
    ]);
  });

  it("reads enabled = false as the user's choice even when the table holds another key", () => {
    expect(
      planFor({ "@test/plain": { enabled: false, url: "wss://x" } }).decisions["@test/plain"],
    ).toStrictEqual(chosenOff("disabled in pico.toml"));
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
