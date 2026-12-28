import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";

export interface Session {
  readonly launching: Semaphore.Semaphore;
  users: number;
  deleted: boolean;
}

export const sessionStates = () => {
  const sessions = new Map<SessionId, Session>();

  const joined = <A, E, R>(session: SessionId, use: (state: Session) => Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const state = sessions.get(session) ?? {
          launching: Semaphore.makeUnsafe(1),
          users: 0,
          deleted: false,
        };
        sessions.set(session, state);
        state.users += 1;
        return state;
      }),
      use,
      (state) =>
        Effect.sync(() => {
          state.users -= 1;
          if (state.users === 0 && !state.deleted) sessions.delete(session);
        }),
    );

  const inSession = <A, E, R>(
    session: SessionId | undefined,
    use: (state: Session | undefined) => Effect.Effect<A, E, R>,
  ) => (session === undefined ? use(undefined) : joined(session, use));

  return { joined, inSession };
};
