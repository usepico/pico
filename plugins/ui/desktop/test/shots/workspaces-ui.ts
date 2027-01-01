import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { asking, failing, holding, saying } from "../pico.ts";
import type { PluginShots, Scene } from "./define.ts";

const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T5W${n}`;

const seen = (scene: Scene, session: string) =>
  Effect.gen(function* () {
    const { last } = (yield* scene.call("pico/transcript/read", { session, limit: 1 })) as {
      readonly last: number;
    };
    yield* scene.call("pico/unread/read", { session, through: last });
  });

export const workspacesUi: PluginShots = {
  plugin: "workspaces-ui",
  home: "own",
  size: { width: 480, height: 600 },
  prepare: (scene) =>
    Effect.gen(function* () {
      const billing = yield* scene.workspace("billing");
      const docs = yield* scene.workspace("docs");
      const question = asking([{ question: "Which database?", options: [{ label: "Postgres" }] }]);
      yield* billing.chat(id(1), question);
      yield* billing.send(id(2), holding("Add a retry to the webhook"));
      yield* docs.chat(id(4), failing("x"));
      yield* billing.chat(id(3), saying("Done"));
      yield* docs.chat(id(5), saying("Done"));
      yield* docs.chat(id(6), saying("Done"));
      const titles = [
        "Fix invoice rounding",
        "Retry the webhook",
        "Split the payments module",
        "Publish the release notes",
        "Draft the migration guide",
        "Review the API reference",
      ];
      for (const [n, title] of titles.entries())
        yield* scene.call("pico/titles/set", { session: id(n + 1), title });
      yield* seen(scene, id(3));
      yield* seen(scene, id(5));
      yield* scene.call("pico/pins/pin", { session: id(6), pinned: true });
      yield* seen(scene, id(6));
      yield* scene.clock((yield* Clock.currentTimeMillis) + 3.5 * 3_600_000);
    }),
  shots: [
    {
      name: "tree",
      list: true,
      wait: 'body:has([data-mark="failed"]):has([data-mark="needs you"]):has([data-mark="running"]):has-text("Review the API reference"):has-text("Split the payments module"):has-text("Draft the migration guide"):has-text("3h")',
      withoutScrollbars: true,
      shoot: ['[data-group="pico/workspaces-ui/pinned"]', '[data-mark="failed"]'],
      margin: 8,
      limit: { height: 324 },
    },
  ],
};
