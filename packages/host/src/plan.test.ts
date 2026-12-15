import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import type { HostPlugin } from "@usepico/host";
import { planOf } from "@usepico/host/plan";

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

const planFor = (tables: Tables, unknownKeys: ReadonlyArray<string> = []) =>
  Effect.map(
    planOf({ plugins: new Map(Object.entries(tables)), unknownKeys }, plugins),
    (plan) => ({
      decisions: Object.fromEntries(
        plan.plugins.map(({ plugin, decision }) => [plugin.package, decision]),
      ),
      warnings: plan.warnings,
    }),
  );

const start = (settings: unknown) => ({ _tag: "Start", settings });
const off = (reason: string) => ({ _tag: "Off", reason });

describe("planOf", () => {
  it.effect(
    "starts each plugin enabled by default with its settings decoded from an empty table when pico.toml is empty",
    () =>
      Effect.gen(function* () {
        expect(yield* planFor({})).toStrictEqual({
          decisions: {
            "@test/greeter": start({}),
            "@test/plain": start({}),
            "@test/shy": off("off by default"),
          },
          warnings: [],
        });
      }),
  );

  it.effect("starts a plugin with the settings its table holds besides enabled", () =>
    Effect.gen(function* () {
      expect(
        (yield* planFor({ "@test/greeter": { enabled: true, greeting: "hi" } })).decisions[
          "@test/greeter"
        ],
      ).toStrictEqual(start({ greeting: "hi" }));
    }),
  );

  it.effect(
    "lets enabled = true start a plugin that is off by default, and enabled = false stop one that is on",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* planFor({ "@test/shy": { enabled: true }, "@test/plain": { enabled: false } }))
            .decisions,
        ).toStrictEqual({
          "@test/greeter": start({}),
          "@test/plain": off("disabled in pico.toml"),
          "@test/shy": start({}),
        });
      }),
  );

  it.effect("does not decode the settings of a plugin its table disables", () =>
    Effect.gen(function* () {
      expect(
        (yield* planFor({ "@test/greeter": { enabled: false, greeting: 3 } })).decisions[
          "@test/greeter"
        ],
      ).toStrictEqual(off("disabled in pico.toml"));
    }),
  );

  it.effect("turns off a plugin whose table fails its settings schema, naming every bad key", () =>
    Effect.gen(function* () {
      expect(
        (yield* planFor({ "@test/greeter": { greeting: 3, loud: true } })).decisions[
          "@test/greeter"
        ],
      ).toStrictEqual(
        off("bad settings: loud: Expected no excess property; greeting: Expected string"),
      );
    }),
  );

  it.effect("turns off a plugin without settings whose table sets any key besides enabled", () =>
    Effect.gen(function* () {
      expect(
        (yield* planFor({ "@test/plain": { enabled: true, loud: true, quiet: false } })).decisions[
          "@test/plain"
        ],
      ).toStrictEqual(
        off("bad settings: loud: Expected no excess property; quiet: Expected no excess property"),
      );
    }),
  );

  it.effect("turns off a plugin whose enabled is not a boolean", () =>
    Effect.gen(function* () {
      expect(
        (yield* planFor({ "@test/shy": { enabled: "yes" } })).decisions["@test/shy"],
      ).toStrictEqual(off("bad settings: enabled: Expected boolean"));
    }),
  );

  it.effect(
    "warns about tables that match no plugin, then unknown top-level keys, each in the order pico.toml lists them",
    () =>
      Effect.gen(function* () {
        expect(
          (yield* planFor({ "@acme/b": {}, "@test/plain": {}, "@acme/a": {} }, ["zeta", "alpha"]))
            .warnings,
        ).toStrictEqual([
          '[plugins."@acme/b"] matches no plugin',
          '[plugins."@acme/a"] matches no plugin',
          "pico.toml: unknown key zeta",
          "pico.toml: unknown key alpha",
        ]);
      }),
  );
});
