import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { ComposerUi, PopupHandler } from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { MentionsUi, popupType } from "./api.ts";
import { forgetWhere, rowsOf } from "./rows.ts";
import { triggerOf } from "./trigger.ts";

const popup = PopupHandler(popupType).toLayer({
  open: (range) => {
    const opened = triggerOf(range);
    if (opened === null) forgetWhere();
    return opened;
  },
  rows: (opened, session) =>
    Stream.unwrap(
      Effect.map(MentionsUi.hooks.sources.runner, (run) =>
        run(Stream.succeed([])).pipe(
          Stream.switchMap((sources) => rowsOf(sources, opened, session)),
        ),
      ),
    ),
});

export default UiPlugin.define(MentionsUi, {
  features: Layer.mergeAll(popup),
  hooks: [
    ComposerUi.hooks.popups.on("extend", (all) => [...all, { type: ActionName.make(popupType) }]),
  ],
});
