import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, Drafts, headOf, isSending } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";

// What a conversation shows above its message field.
export const Page = UiSchema.TaggedEnum({
  Session: {},
  New: { workspace: Schema.NullOr(WorkspaceId) },
  Starting: {},
  Discarded: {},
});
export type Page = typeof Page.Type;

export class PageOf extends Query.StreamService<PageOf>()("pico/conversation-ui/PageOf", {
  args: { session: SessionId },
  success: Page,
}) {}

export const pageOf = (
  session: SessionId,
  drafts: ReadonlyArray<Draft>,
  discarded: ReadonlyArray<Draft>,
): Page => {
  const head = headOf(drafts, session);
  const draft = drafts.find((each) => each.session === head);
  if (draft === undefined && discarded.some((each) => each.session === session))
    return Page.Discarded();
  if (draft === undefined || draft.start === null) return Page.Session();
  return isSending(draft) ? Page.Starting() : Page.New({ workspace: draft.start.workspace });
};

export const pages = PageOf.toLayer(
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    return ({ session }: { readonly session: SessionId }) =>
      Stream.zipLatestWith(drafts.all, drafts.discarded, (all, discarded) =>
        pageOf(session, all, discarded),
      ).pipe(Stream.changesWith((a, b) => Equal.equals(a, b)));
  }),
);
