import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, Tabs } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { WorkspaceId } from "@usepico/workspaces/api";
import { currentOf, newSession } from "../new-session.ts";

export class Discarded extends Query.StreamService<Discarded>()("pico/workspaces-ui/Discarded", {
  success: Schema.Array(SessionId),
}) {}

export const discarded = Discarded.toLayer(
  Drafts.useSync(
    (drafts) => () => Stream.map(drafts.discarded, (all) => all.map(({ session }) => session)),
  ),
);

export class Current extends Query.StreamService<Current>()("pico/workspaces-ui/Current", {
  success: Schema.NullOr(SessionId),
}) {}

export const current = Current.toLayer(
  Tabs.useSync(
    (tabs) => () =>
      tabs.all.pipe(
        Stream.map(({ near }) => currentOf(near)),
        Stream.changes,
      ),
  ),
);

export class New extends Command.Service<New>()("pico/workspaces-ui/New", {
  success: Schema.NullOr(SessionId),
}) {}

export class BeginIn extends Command.Service<BeginIn>()("pico/workspaces-ui/BeginIn", {
  args: { workspace: WorkspaceId },
  success: SessionId,
}) {}

export class Discard extends Command.Service<Discard>()("pico/workspaces-ui/Discard", {
  args: { session: SessionId },
  success: Schema.Boolean,
}) {}

export class Restore extends Command.Service<Restore>()("pico/workspaces-ui/Restore", {
  args: { session: SessionId },
}) {}

export const commands = Layer.mergeAll(
  New.toLayer(
    Effect.gen(function* () {
      const tabs = yield* Tabs;
      const open = yield* newSession;
      return () =>
        Effect.flatMap(Stream.runHead(tabs.all), (shown) =>
          open(Option.match(shown, { onNone: () => [], onSome: ({ near }) => near })),
        );
    }),
  ),
  // The lists may not have the workspace yet, so nothing asks them for it.
  BeginIn.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ workspace }) =>
          Effect.gen(function* () {
            const session = SessionId.make(yield* newUlid);
            yield* drafts.begin(session, workspace);
            return session;
          }),
    ),
  ),
  Discard.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ session }) =>
          drafts.discard(session),
    ),
  ),
  Restore.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ session }) =>
          drafts.restore(session),
    ),
  ),
);
