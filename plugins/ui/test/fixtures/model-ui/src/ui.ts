import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { Composer, ComposerEvent } from "@usepico/composer-ui/api";
import { SessionModel } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Entries, UiPlugin } from "@usepico/ui/client";

class CurrentModel extends Query.StreamService<CurrentModel>()("acme/model-ui/CurrentModel", {
  args: { session: SessionId },
  success: Schema.NullOr(SessionModel),
}) {}

const decode = Schema.decodeUnknownOption(SessionModel);

const currentModel = CurrentModel.toLayer(
  Entries.useSync(
    (entries) =>
      ({ session }: { readonly session: SessionId }) =>
        Stream.map(entries.latest(session, "model"), (entry) =>
          Option.getOrNull(decode(entry?.data)),
        ),
  ),
);

const MessageField = UiPlugin.original(Composer);

// The session's model in a line above the message field.
const WithModel = Html.component({
  name: "WithModel",
  props: Composer.props,
  model: Schema.Struct({}),
  message: ComposerEvent,
  events: ComposerEvent,
  queries: { model: { query: CurrentModel, args: ($) => ({ session: $.props.session }) } },
}).make({
  init: () => ({}),
  update: { NeedsWorkspace: ($, event) => $.emit(event) },
  view: (h) => {
    const current = Option.getOrNull(AsyncResult.value(h.queries.model));
    return h.div.children(
      h.p
        .attr("aria-label", "Current model")
        .children(`Model: ${current === null ? "none" : current.model.model}`),
      MessageField.render(h, {
        key: "field",
        props: h.props,
        onEmit: { NeedsWorkspace: (event) => event },
        fallback: () => h.p("No message field"),
      }),
    );
  },
});

export default UiPlugin.define(UiPlugin.api("acme/model-ui", {}), {
  replaces: Composer.toLayer(WithModel).pipe(Layer.provide(currentModel)),
});
