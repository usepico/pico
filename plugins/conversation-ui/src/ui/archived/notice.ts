import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { PanelEvent } from "@usepico/composer-ui/api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { ArchivedNotice } from "../../api.ts";
import { ArchivedIds, archivedIds } from "./archived-ids.ts";
import styles from "./notice.module.css";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Unarchived: { focus: Schema.Boolean },
  Failed: { line: Schema.String },
});

const Model = Schema.Struct({ problem: Schema.NullOr(Schema.String) });

const noticeAttribute = "data-archived-notice";

// The browser's own, which the types this package is checked with leave out.
interface Focused {
  readonly closest: (selector: string) => unknown;
}
const focused = () =>
  (
    globalThis as unknown as {
      readonly document: { readonly activeElement: Focused | null; readonly body: Focused };
    }
  ).document;

// The notice goes when the answer comes, and takes the focus with it, which then rests on the page. The
// message field takes it back only from the notice or from the page, so that typing elsewhere is never moved.
const focusIsFree = () => {
  const { activeElement, body } = focused();
  return (
    activeElement === null ||
    activeElement === body ||
    activeElement.closest(`[${noticeAttribute}]`) != null
  );
};

const viewOver = (daemon: typeof Daemon.Service) => {
  const Unarchive = Command.make(
    "pico/conversation-ui/Unarchive",
    { args: { session: SessionId } },
    ({ session }) =>
      daemon.call(LoopApi.actions.archive, { session, archived: false }).pipe(
        Effect.match({
          onSuccess: () => Message.Unarchived({ focus: focusIsFree() }),
          onFailure: (failed) =>
            Message.Failed({
              line:
                failed.mayHaveRun === true
                  ? "pico did not answer, so the session may have been unarchived."
                  : `Could not unarchive: ${failed._tag === "Offline" ? "pico is not connected." : failed.message}`,
            }),
        }),
      ),
  );

  return Html.component({
    name: "ArchivedNotice",
    props: ArchivedNotice.props,
    model: Model,
    message: Message,
    events: PanelEvent,
    queries: { archived: { query: ArchivedIds, args: () => ({}) } },
  }).make({
    init: () => ({ problem: null }),
    update: {
      Pressed: ($) => $.set({ problem: null }).run(Unarchive.make({ session: $.props.session })),
      Unarchived: ($, { focus }) => $.set({ problem: null }).emit(PanelEvent.Gives({ focus })),
      Failed: ($, { line }) => $.set({ problem: line }),
    },
    view: (h, { problem }) => {
      const archived = Option.getOrElse(
        AsyncResult.value(h.queries.archived),
        (): ReadonlyArray<SessionId> => [],
      );
      const root = h.div.class(styles.root);
      if (!archived.includes(h.props.session)) return root;
      return root.children(
        h.section
          .class(styles.notice)
          .attrs({ [noticeAttribute]: "", "aria-label": "Archived session" })
          .children(
            h.p.class(styles.text).children("Archived. Sending a message unarchives it."),
            h.button
              .class(styles.button)
              .attr("type", "button")
              .on("click", Message.Pressed())
              .children("Unarchive"),
            problem !== null && h.p.class(styles.problem).attr("role", "alert").children(problem),
          ),
      );
    },
  });
};

export const archivedNotice = Layer.unwrap(
  Effect.map(Daemon, (daemon) => ArchivedNotice.toLayer(viewOver(daemon))),
).pipe(Layer.provide(archivedIds));
