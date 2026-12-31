import * as Effect from "effect/Effect";
import type { SessionId } from "@usepico/transcript/api";
import type { Element as DomElement, Window } from "happy-dom";
import { daemonDouble, sessionId, workspace } from "./tree.ts";

export const dom = globalThis as unknown as Window;

export const harbor = workspace(1, "harbor");
export const attic = workspace(2, "attic", true);
export const [a, b, c, d] = [1, 2, 3, 4].map(sessionId) as [
  SessionId,
  SessionId,
  SessionId,
  SessionId,
];
export const named = (session: SessionId, title: string | null) => ({ session, title });
export const cache = named(b, "Cache notes");
export const noWorkspace = "No workspace";

// Every heading the element draws from now on, at each change.
export const headingsSeen = (element: DomElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const seen = new Set<string>();
      const record = () => {
        for (const heading of element.querySelectorAll("h2")) seen.add(heading.textContent);
      };
      const observer = new dom.MutationObserver(record);
      observer.observe(element as never, { subtree: true, childList: true, characterData: true });
      record();
      return { seen, observer };
    }),
    ({ observer }) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.map(({ seen }) => seen));

export const harborWithA = Effect.gen(function* () {
  dom.localStorage.clear();
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([harbor]);
  yield* daemon.set.members(harbor.id, [a]);
  return daemon;
});

export const askedOf = (
  daemon: {
    readonly called: ReadonlyArray<{
      readonly name: string;
      readonly input: Record<string, unknown>;
    }>;
  },
  name: string,
  session: SessionId,
) =>
  daemon.called.filter(({ name: each, input }) => each === name && input["session"] === session)
    .length;
