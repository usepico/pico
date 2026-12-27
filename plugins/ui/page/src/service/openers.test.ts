import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Drafts } from "@usepico/ui/client";
import { offersOf } from "@usepico/ui-page/menu";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  settled,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";

it.effect(
  "the openers of a loaded plugin read the window's services, and what they offer comes again after each change",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const tab = { feature: "acme/todo/list", props: {} };
      const openers = Stream.unwrap(
        Drafts.useSync((drafts) =>
          Stream.concat(
            Stream.succeed([]),
            Stream.map(drafts.all, (all) => [
              { label: `${all.length} drafts`, open: () => Effect.succeed(tab) },
            ]),
          ),
        ),
      );
      const { importBundle } = bundles([], {
        [textA]: uiModule("acme/todo", Layer.empty, [], openers),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const { openers: offered } = yield* offersOf(Stream.succeed(list)).pipe(
        Stream.filter((offer) => offer.openers.length > 0),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      expect(offered.map(({ label }) => label)).toStrictEqual(["0 drafts"]);
      expect(yield* offered[0]?.open([]) ?? Effect.void).toStrictEqual(tab);
    }).pipe(Effect.scoped),
  30_000,
);

it.effect(
  "an opener under way keeps the layer of its plugin open after that left the list, and one pressed later does not run",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const server = yield* startServer(home, serverDir, []);
      const tab = { feature: "acme/todo/list", props: {} };
      const answer = yield* Deferred.make<typeof tab>();
      const events: Array<string> = [];
      const note = (event: string) => Effect.sync(() => events.push(event));
      const { importBundle } = bundles([], {
        [textA]: uiModule(
          "acme/todo",
          Layer.effectDiscard(Effect.addFinalizer(() => note("closed"))),
          [],
          Stream.make([
            {
              label: "New list",
              open: () => Effect.andThen(note("pressed"), Deferred.await(answer)),
            },
          ]),
        ),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, reconnect } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      const { openers } = yield* offersOf(Stream.succeed(list)).pipe(
        Stream.filter((offer) => offer.openers.length > 0),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      const press = Effect.forkScoped(openers[0]?.open([]) ?? Effect.die("no opener"));
      const first = yield* press;
      yield* settled(() => events.length === 1);
      yield* server.stop;
      source.set([]);
      yield* reconnect(startServer(home, serverDir, []));
      yield* until((plugins) => plugins.length === 0);
      const late = yield* press;
      yield* settled(() => false);
      expect(events).toStrictEqual(["pressed"]);
      expect((yield* Fiber.await(late))._tag).toBe("Failure");
      yield* Deferred.succeed(answer, tab);
      expect(yield* Fiber.join(first)).toStrictEqual(tab);
      yield* settled(() => events.length === 2);
      expect(events).toStrictEqual(["pressed", "closed"]);
    }).pipe(Effect.scoped),
  30_000,
);
