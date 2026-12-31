import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { ComposerUi, PopupHandler } from "@usepico/composer-ui/api";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const source = "acme/crashing-mentions-ui/throws";
const dies = "acme/crashing-mentions-ui/dies";
const popup = "acme/crashing-mentions-ui/popup";

// A group whose search throws, a group whose stream dies, a popup whose open throws, and a handler of the
// sources hook that throws.
export default UiPlugin.define(
  UiPlugin.api("acme/crashing-mentions-ui", {
    features: [MentionSource(source), MentionSource(dies), PopupHandler(popup)],
  }),
  {
    features: Layer.mergeAll(
      MentionSource(source).toLayer({
        search: (): Stream.Stream<never> => {
          throw new Error("the search threw");
        },
      }),
      MentionSource(dies).toLayer({ search: () => Stream.die("the stream died") }),
      PopupHandler(popup).toLayer({
        open: (): never => {
          throw new Error("the popup threw");
        },
        rows: () => Stream.empty,
      }),
    ),
    hooks: [
      MentionsUi.hooks.sources.on("extend", (all) => [
        ...all,
        { type: ActionName.make(source), title: "Throws" },
        { type: ActionName.make(dies), title: "Dies" },
      ]),
      MentionsUi.hooks.sources.on("filter", () => {
        throw new Error("the handler threw");
      }),
      ComposerUi.hooks.popups.on("extend", (all) => [...all, { type: ActionName.make(popup) }]),
    ],
  },
);
