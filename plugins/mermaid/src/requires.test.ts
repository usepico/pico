import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { Plugin } from "@usepico/kernel-api";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import mermaid from "./index.ts";

const standIn = Plugin.define(MermaidUiApi, { setup: () => Effect.succeed({}) });

const statusWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [mermaid, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === mermaid)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside pico/mermaid-ui, and off without it", () =>
  Effect.gen(function* () {
    expect(yield* statusWith([standIn])).toStrictEqual({ _tag: "On" });
    expect(yield* statusWith([])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/mermaid-ui"] },
    });
  }),
);
