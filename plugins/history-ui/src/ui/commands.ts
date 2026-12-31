import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import { LoopApi } from "@usepico/loop/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { notConnected } from "./data.ts";
import * as UiSchema from "effect/ui/UiSchema";
import { Choice, Show } from "./rows.ts";

const Where = Schema.Literals(["reuse", "beside"]);

export const Message = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Int },
  TypedQuery: { query: Schema.String },
  PickedShow: { show: Show },
  PickedWorkspace: { choice: Choice },
  ClickedRow: { session: SessionId, seq: Schema.NullOr(Seq), where: Where },
  PressedUnarchive: { session: SessionId, title: Schema.String, leaving: Schema.Boolean },
  Unarchived: { session: SessionId },
  FailedUnarchive: { session: SessionId, title: Schema.String, message: Schema.String },
});

export class Unarchive extends Command.Service<Unarchive>()("pico/history-ui/Unarchive", {
  args: { session: SessionId, title: Schema.String },
  success: Message,
}) {}

export const unarchive = Unarchive.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    return ({ session, title }) =>
      daemon.call(LoopApi.actions.archive, { session, archived: false }).pipe(
        Effect.match({
          onSuccess: (answer) =>
            answer._tag === "NoSession"
              ? Message.FailedUnarchive({ session, title, message: "the session no longer exists" })
              : Message.Unarchived({ session }),
          onFailure: (failed) =>
            Message.FailedUnarchive({
              session,
              title,
              message: failed._tag === "Failed" ? failed.message : notConnected,
            }),
        }),
      );
  }),
);

const rowSelector = "li[data-session]";

// Moves the focus off the row whose Unarchive was pressed before the row changes under it: to its own row's
// button while the row stays, else to the next row's button, the one before it, or the search field. It does
// nothing when the focus is not in that row, so a person who moved on is not followed.
export const Heir = Command.make(
  "pico/history-ui/Heir",
  { args: { session: SessionId, leaving: Schema.Boolean } },
  ({ session, leaving }) =>
    Effect.sync(() => {
      const row = document.activeElement?.closest(rowSelector);
      if (!(row instanceof HTMLElement) || row.dataset["session"] !== session)
        return Component.noop;
      const page = row.closest("[data-history]");
      const rows = [...(page?.querySelectorAll(rowSelector) ?? [])];
      const at = rows.indexOf(row);
      const opener = (each: Element | undefined) => each?.querySelector<HTMLElement>("[data-open]");
      const target = leaving
        ? (opener(rows[at + 1]) ??
          opener(rows[at - 1]) ??
          page?.querySelector<HTMLElement>("[data-autofocus]"))
        : opener(row);
      target?.focus();
      return Component.noop;
    }),
);
