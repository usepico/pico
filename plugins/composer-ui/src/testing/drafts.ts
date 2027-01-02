import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { SessionId } from "@usepico/transcript/api";
import { Change, ChangeDraft, drafts, SessionDraft } from "../ui/drafts.ts";
import { conversationLines } from "./lines.ts";

// What the composers of a window change and show its drafts through. type and submit are the bodies of
// the Commands that a key in the field and Enter run.
export const composerDrafts = Effect.map(
  Layer.build(drafts.pipe(Layer.provide(conversationLines))),
  (context) => ({
    type: (session: SessionId, text: string) =>
      Context.get(
        context,
        ChangeDraft,
      )({
        session,
        change: Change.Typed({ text }),
      }) as Effect.Effect<unknown>,
    submit: (session: SessionId) =>
      Context.get(
        context,
        ChangeDraft,
      )({ session, change: Change.Submitted() }) as Effect.Effect<unknown>,
    shown: (session: SessionId) =>
      Context.get(context, AtomRegistry.AtomRegistry).get(SessionDraft.family(session)),
  }),
);
