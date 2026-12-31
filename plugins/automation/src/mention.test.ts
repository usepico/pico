import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as KernelLayer from "@usepico/kernel";
import { Hooks, KernelApi, Plugin, PluginName } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { automation } from "./index.ts";
import { automationMention } from "./api.ts";

// Stands in for pico/mentions, the only plugin that may run its hook, and runs it once for pico/automation.
const expanded = (items: ReadonlyArray<{ readonly type: string; readonly id: string }>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: "pico-automation-mention-" });
    yield* seedSettings(`${dir}/settings`, {});
    const done =
      yield* Deferred.make<ReadonlyArray<{ readonly id: string; readonly text: string | null }>>();
    const mentions = Plugin.define(MentionsApi, {
      requires: [KernelApi],
      setup: () =>
        Hooks.on(
          KernelApi.hooks.started,
          () =>
            Effect.asVoid(
              Effect.forkDetach(
                Hooks.run(
                  MentionsApi.hooks.expand,
                  items.map(({ type, id }) => ({ type, id, text: null })),
                  { plugins: [Schema.decodeSync(PluginName)("pico/automation")] },
                ).pipe(Effect.flatMap((answered) => Deferred.succeed(done, answered))),
              ),
            ),
          { stage: "extend" },
        ),
    });
    const named = { settings, automation, mentions };
    const plugins = yield* Effect.forEach(Object.entries(named), ([name, definition]) =>
      Effect.as(fs.makeDirectory(`${dir}/${name}`, { recursive: true }), {
        definition,
        paths: { data: `${dir}/${name}`, user: dir, homedir: dir },
      }),
    );
    yield* Layer.build(KernelLayer.layer({ plugins }));
    return yield* Deferred.await(done);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

it.effect("answers a mention of an automation with its name, and none that has no name", () =>
  Effect.gen(function* () {
    const answered = yield* expanded([
      { type: "pico/automation/automation", id: "acme/ci/check" },
      { type: automationMention, id: "" },
      { type: "pico/automation/other", id: "acme/ci/check" },
    ]);
    expect(answered.map(({ id, text }) => [id, text])).toStrictEqual([
      ["acme/ci/check", "acme/ci/check"],
      ["", null],
      ["acme/ci/check", null],
    ]);
  }).pipe(Effect.scoped),
);
