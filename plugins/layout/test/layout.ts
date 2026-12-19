// Boots pico/server, pico/ui and pico/layout on a real kernel in a temporary dir, beside the fixture
// plugins a test names, and runs the test's script once every plugin is up.
import * as Effect from "effect/Effect";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { layout } from "@usepico/layout";
import { LayoutApi } from "@usepico/layout/api";
import server from "@usepico/server";
import ui from "@usepico/ui";
import { UiApi } from "@usepico/ui/api";
import alpha from "./fixtures/plugin-alpha/src/index.ts";
import beta from "./fixtures/plugin-beta/src/index.ts";
import notes from "./fixtures/plugin-notes/src/index.ts";
import opener from "./fixtures/plugin-opener/src/index.ts";
import redDrop from "./fixtures/plugin-red-drop/src/index.ts";
import shifting from "./fixtures/plugin-shifting/src/index.ts";
import solar from "./fixtures/plugin-solar/src/index.ts";
import tealInfo from "./fixtures/plugin-teal-info/src/index.ts";
import tools from "./fixtures/plugin-tools/src/index.ts";

const fixtures = {
  alpha,
  beta,
  notes,
  opener,
  shifting,
  solar,
  tools,
  "red-drop": redDrop,
  "teal-info": tealInfo,
};
type Fixture = keyof typeof fixtures;

export const deviceSource = 'module.exports.Tabs = function Tabs() { return "a stand-in"; };\n';
export const deviceSha256 = new Bun.CryptoHasher("sha256").update(deviceSource).digest("hex");

// pico/layout's subscriptions to pico/ui/opens, counted, and denied while the gate is shut.
export interface OpensGate {
  shut: boolean;
  subscriptions: number;
}

const gating = (gate: OpensGate) =>
  Hooks.on(
    KernelApi.hooks["action-call"],
    (value) => {
      if (value.call.action !== UiApi.actions.opens.name || value.call.by !== LayoutApi.name)
        return Effect.succeed(value);
      gate.subscriptions += 1;
      return Effect.succeed(
        gate.shut ? { call: value.call, decision: Decision.block("the gate is shut") } : value,
      );
    },
    { stage: "extend" },
  );

// pico/layout reads its device code from a file in the temporary dir that holds deviceSource.
export const withLayout = <A, E>(
  named: ReadonlyArray<Fixture>,
  script: Script<A, E>,
  gate?: OpensGate,
) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    yield* Effect.promise(() => Bun.write(`${root}/device.js`, deviceSource));
    return yield* withKernel(
      [
        ["server", server],
        ["ui", ui],
        ["layout", layout(Bun.pathToFileURL(`${root}/device.js`))],
        ...named.map((name) => [name, fixtures[name]] as const),
      ],
      script,
      { dir: root, handlers: gate === undefined ? Effect.void : gating(gate) },
    );
  });
