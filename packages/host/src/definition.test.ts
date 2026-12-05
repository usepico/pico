import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { booted, homeWith, roots } from "../test/boot.ts";

const misfits = [
  "astray",
  "cyclic",
  "either",
  "forged",
  "lazy",
  "leaky",
  "older",
  "snare",
  "sound",
  "trap",
];
const broken = (message: string) => ({ _tag: "Off", reason: { _tag: "Broken", message } });
const reservesEnabled =
  "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off";

describe("Host.layer", () => {
  it.effect(
    "turns off each plugin whose default export core cannot use, with the reason, and starts the rest",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: '[plugins."test/sound"]\nmode = "nested"\nfeature = { enabled = true }\n\n[plugins."test/cyclic"]\nlabel = "ok"\n',
          user: Object.fromEntries(misfits.map((name) => [name, `${roots.misfits}/${name}`])),
        });
        const misfit = (name: string) => `${home}/user/plugins/${name}`;
        const report = yield* booted(home, []);
        expect(report.plugins).toStrictEqual([
          {
            dir: misfit("astray"),
            id: "test/astray",
            status: broken("its action astray_ping belongs to test/other, not to test/astray"),
          },
          { dir: misfit("cyclic"), id: "test/cyclic", status: { _tag: "On" } },
          { dir: misfit("either"), id: "test/either", status: broken(reservesEnabled) },
          {
            dir: misfit("forged"),
            id: "test/forged",
            status: broken(
              'its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]["actions"]["show"]["plugin"]',
            ),
          },
          { dir: misfit("lazy"), id: "test/lazy", status: broken(reservesEnabled) },
          {
            dir: misfit("leaky"),
            id: "test/leaky",
            status: broken(
              "its streaming action leaky_gauge must be a query with expose never, but it is a query with expose eager; its streaming action leaky_alarms must be a query with expose never, but it is a command with expose never",
            ),
          },
          {
            dir: misfit("older"),
            id: "test/older",
            status: broken(
              'its default export is not a Plugin.define(...) value: Missing key\n  at ["defaultEnabled"]',
            ),
          },
          {
            dir: misfit("snare"),
            status: broken(
              "its default export threw while the host read it: the snare fixture's api getter throws",
            ),
          },
          { dir: misfit("sound"), id: "test/sound", status: { _tag: "On" } },
          {
            dir: misfit("trap"),
            id: "test/trap",
            status: broken(
              "its default export threw while the host read it: the trap fixture's setup getter throws",
            ),
          },
        ]);
        expect(report.setups).toStrictEqual([
          ["test/cyclic set up", { settings: { label: "ok" } }],
          ["test/sound set up", { settings: { mode: "nested", feature: { enabled: true } } }],
        ]);
      }),
  );
});
