// The todo fixture's ui module as a loaded Plugin, over a Daemon that lists one todo and never answers a call.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import { memoryCopies, memoryDrafts, memoryTabs, noEntries, withLines } from "@usepico/ui/testing";
import { LayoutLive, type OpenRequest, type Plugin } from "@usepico/ui-page/front-end";

export const todoOver = (requests: Queue.Enqueue<OpenRequest>) =>
  Effect.map(
    Layer.build(
      TodoUi.default.features.pipe(
        Layer.provide(
          Layer.mergeAll(
            Query.layer(),
            Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
            noEntries,
            memoryDrafts(),
            memoryCopies(),
            memoryTabs(),
            LayoutLive(requests),
            Layer.succeed(Daemon, {
              call: () => Effect.never,
              subscribe: () => Stream.succeed([{ id: "1", text: "buy milk" }]),
            } as never),
          ).pipe(withLines),
        ),
      ),
    ),
    (context): Extract<Plugin, { readonly _tag: "Loaded" }> => ({
      _tag: "Loaded",
      plugin: "acme/todo",
      id: "a".repeat(64),
      context,
      replaces: Context.empty(),
      tabs: TodoUi.default.tabs,
      openers: Stream.empty,
      sidebars: TodoUi.default.sidebars,
      titles: [],
      marks: [],
      hooks: [],
      commands: [],
      presets: [],
      bar: [],
      stylesheet: "",
      hold: Effect.succeed(true),
    }),
  );
