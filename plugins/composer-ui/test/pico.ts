// A double of what pico does with the calls that start a session, over one that records its messages and
// images. Each call takes effect once, as pico's do: a session stays in the workspace it first opened in
// and keeps the model it was created with until set-model.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { ModelRef } from "@usepico/models/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  Daemon,
  type DaemonFailed,
  type Draft,
  Drafts,
  type DraftStart,
  type UiPlugin,
} from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import { daemonDouble, openWindow } from "./composer.ts";

export const [p, q] = [
  WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"),
  WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W2"),
];
export const fable = { provider: "acme", model: "fable" };
export const opus = { provider: "acme", model: "opus", effort: "high" };

type Session = { workspace: WorkspaceId | null; model?: ModelRef };
type Input = {
  readonly workspace: WorkspaceId | null;
  readonly session: SessionId;
  readonly id: SessionId;
  readonly model: ModelRef;
};

const lost: DaemonFailed = { _tag: "Offline", reason: "lost the connection to pico/server" };

export const picoWith = (
  given: ReadonlyArray<Draft>,
  others: ReadonlyArray<UiPlugin.Defined> = [],
) =>
  Effect.gen(function* () {
    const double = yield* daemonDouble;
    const sessions = new Map<string, Session>();
    const listed = yield* SubscriptionRef.make<ReadonlyArray<{ readonly id: string }>>([]);
    const calls: Array<string> = [];
    const archived = new Set<WorkspaceId>();
    const refused = new Set<string>();
    const deleted = new Set<string>();
    let listing = true;
    const latches = new Map<string, Latch.Latch>();
    let cut: string | undefined;
    const done = (name: string, input: Input) => {
      switch (name) {
        case "open": {
          if (deleted.has(input.session)) return Effect.succeed({ _tag: "SessionDeleted" });
          const before = sessions.get(input.session);
          if (before === undefined && input.workspace !== null && archived.has(input.workspace))
            return Effect.succeed({ _tag: "WorkspaceArchived" });
          if (before?.workspace != null && before.workspace !== input.workspace)
            return Effect.succeed({
              _tag: "SessionInOtherWorkspace",
              workspace: before.workspace,
            });
          sessions.set(input.session, before ?? { workspace: input.workspace });
          return Effect.succeed({ _tag: "Opened", cwd: `/tmp/${input.session}` });
        }
        case "create": {
          if (deleted.has(input.id)) return Effect.succeed({ _tag: "Deleted" });
          const session = sessions.get(input.id);
          if (session === undefined) return Effect.die("created before it was opened");
          if (refused.has(input.model.model))
            return Effect.fail({ _tag: "Failed", message: `${input.model.model} is not ready` });
          if (session.model !== undefined) return Effect.succeed({ _tag: "Exists" });
          session.model = input.model;
          return Effect.as(
            listing
              ? SubscriptionRef.update(listed, (all) => [...all, { id: input.id }])
              : Effect.void,
            { _tag: "Created" },
          );
        }
        default: {
          const session = sessions.get(input.session);
          if (session?.model === undefined) return Effect.succeed({ _tag: "NoSession" });
          session.model = input.model;
          return Effect.succeed({ _tag: "Set", seq: 1 });
        }
      }
    };
    const daemon = Daemon.of({
      call: ((action: { readonly name: string }, input: Input) =>
        Effect.gen(function* () {
          const name = action.name.split("/").at(-1) ?? "";
          calls.push(name);
          yield* latches.get(name)?.await ?? Effect.void;
          const answer = ["open", "create", "set-model"].includes(name)
            ? done(name, input)
            : double.daemon.call(action as never, input as never);
          const answered = yield* answer as Effect.Effect<unknown, DaemonFailed>;
          if (cut !== name) return answered;
          cut = undefined;
          return yield* Effect.fail(lost);
        })) as never,
      subscribe: (() => SubscriptionRef.changes(listed)) as never,
    });
    const memory = yield* Layer.build(memoryDrafts(given));
    let noRoom = false;
    // Drafts of a device that cannot store a move while noRoom holds.
    const own = Context.get(memory, Drafts);
    const context = Context.make(
      Drafts,
      Drafts.of({
        ...own,
        move: (from, to) => (noRoom ? Effect.succeed(from) : own.move(from, to)),
      }),
    );
    return {
      ...double,
      sessions,
      calls,
      archived,
      refused,
      // Stops pico/transcript/sessions from telling of the sessions made from now on, as a window that
      // is cut off from pico does not hear of them.
      unlist: Effect.sync(() => void (listing = false)),
      // The device cannot store a draft's move while on.
      noRoom: (on: boolean) => Effect.sync(() => void (noRoom = on)),
      // Deletes the session in pico, as a second window can, so pico answers its id as deleted from then on.
      remove: (session: SessionId) =>
        Effect.sync(() => {
          sessions.delete(session);
          deleted.add(session);
        }),
      drafts: own,
      window: yield* openWindow(
        { ...double, daemon },
        undefined,
        Layer.succeedContext(context),
        others,
      ),
      // The next call of the action reaches pico, and its answer is lost.
      cutAfter: (name: string) => Effect.sync(() => void (cut = name)),
      // Holds the calls of the action until the effect it gives runs.
      hold: (name: string) =>
        Effect.map(Latch.make(false), (latch) => {
          latches.set(name, latch);
          return latch.open;
        }),
      // Tells of the session without the call that made it.
      list: (session: SessionId) =>
        SubscriptionRef.update(listed, (all) => [...all, { id: session }]),
    };
  });

export const newDraft = (
  session: SessionId,
  text: string,
  model: ModelRef | null = fable,
  workspace: DraftStart["workspace"] = p,
): Draft => ({ session, start: { workspace, model }, text, images: [], messages: [] });
