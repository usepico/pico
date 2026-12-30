import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type PanelId, Tabs } from "@usepico/ui/client";
import type { Ask } from "./search.ts";

export const askOf = (panel: PanelId) =>
  Effect.gen(function* () {
    const tabs = yield* Tabs;
    const shown = yield* Stream.runHead(tabs.all);
    const open = Option.match(shown, {
      onNone: () => [],
      onSome: ({ near, others }) => [...near, ...others],
    });
    return {
      panel,
      isOpen: (tab) =>
        open.some(
          (each) => Equal.equals(each.feature, tab.feature) && Equal.equals(each.props, tab.props),
        ),
    } satisfies Ask;
  });
