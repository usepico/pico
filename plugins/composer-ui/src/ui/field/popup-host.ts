import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ComposerUi, type Popup } from "../../api.ts";

// The popups hook's value, run again each time the UI plugins change, and the popups of this window that were skipped.
export class PopupHost extends Context.Service<
  PopupHost,
  {
    readonly list: Stream.Stream<ReadonlyArray<Popup>>;
    readonly skipped: Set<string>;
  }
>()("pico/composer-ui/PopupHost") {}

export const popups = Layer.effect(
  PopupHost,
  Effect.map(ComposerUi.hooks.popups.runner, (run) => ({
    list: run(Stream.succeed<ReadonlyArray<Popup>>([])),
    skipped: new Set<string>(),
  })),
);
