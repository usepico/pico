import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Command from "effect/ui/Command";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, noWorkspace } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { needsModel } from "./draft.ts";
import { Change, changeDraft } from "./drafts.ts";

// Gives a session pico does not have yet a draft that holds text, in no workspace, and sends it as the
// composer does when its send button is pressed. It answers the session at once: the message leaves in
// the background, and a session that pico accepts shows it as sent. sent is false when nothing left, because
// the draft has no model yet: the text then stays in the session's field for the user to send.
export class StartWith extends Command.Service<StartWith>()("pico/composer-ui/StartWith", {
  args: { text: Schema.String },
  success: Schema.Struct({ session: SessionId, sent: Schema.Boolean }),
}) {}

export const startWith = StartWith.toLayer(
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    const change = yield* changeDraft;
    return ({ text }) =>
      Effect.gen(function* () {
        const session = SessionId.make(yield* newUlid);
        yield* drafts.begin(session, noWorkspace);
        yield* drafts.update(session, (draft) => ({ ...draft, text }));
        yield* change({ session, change: Change.Submitted() });
        const draft = yield* drafts.of(session);
        return { session, sent: !needsModel(draft) };
      });
  }),
).pipe(Layer.provideMerge(AtomRegistry.layer));
