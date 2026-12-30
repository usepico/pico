import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { UiPlugin } from "@usepico/ui/client";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

it.effect(
  "gives a plugin's layer the openers the shell hands on, as they are now and after each change",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const seen: Array<ReadonlyArray<string>> = [];
      const reading = Layer.effectDiscard(
        Effect.gen(function* () {
          const { openers } = yield* UiPlugin.Loaded;
          yield* Stream.runForEach(openers, (list) =>
            Effect.sync(() => void seen.push(list.map(({ label }) => label))),
          ).pipe(Effect.forkScoped);
        }),
      );
      const { importBundle } = bundles([], { [textA]: uiModule("acme/todo", reading) });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, openers } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      yield* until(loaded("acme/todo", sha256Of(textA)));
      yield* Effect.yieldNow.pipe(Effect.repeat({ until: () => seen.length > 0, times: 1_000 }));
      expect(seen).toStrictEqual([[]]);
      yield* SubscriptionRef.set(openers, [
        { plugin: "acme/mine", label: "New session", run: () => Effect.void },
      ]);
      yield* Effect.yieldNow.pipe(Effect.repeat({ until: () => seen.length > 1, times: 1_000 }));
      expect(seen).toStrictEqual([[], ["New session"]]);
    }).pipe(Effect.scoped),
  30_000,
);
