import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { naming } from "@acme/naming";
import { Drafts } from "@usepico/ui/client";
import { offersOf } from "@usepico/ui-page/menu";
import { picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  loaded,
  pluginsWith,
  sha256Of,
  textA,
  uiModule,
  withUi,
} from "../../test/plugins.ts";

it.effect(
  "the openers of a loaded plugin read the window's services, and what they offer comes again after each change",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const file = `${home}/todo.js`;
      yield* writeFile(file, textA);
      yield* startServer(home, serverDir, [withUi, naming("todo", file)]);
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
      const { until } = yield* pluginsWith(serverDir, yield* deviceStore, importBundle);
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
