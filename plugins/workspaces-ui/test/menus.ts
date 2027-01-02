import * as Effect from "effect/Effect";
import type { SessionId } from "@usepico/transcript/api";
import type { FolderDialog } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import {
  daemonDouble,
  daemonDoubleWith,
  sessionId,
  settled,
  show,
  titled,
  treeOf,
  workspace,
} from "./tree.ts";

export const s0 = sessionId(0);
export const s1 = sessionId(1);
export const demo = workspace(1, "demo");

export const rowMenu = ["Pin", "Open to the side", "Copy ID", "Archive"];

export type Double = Effect.Success<typeof daemonDouble>;

export const status = (element: DomElement) =>
  element.querySelector('[role="status"]')?.textContent;
export const alert = (element: DomElement) =>
  element.querySelector('nav > div > [role="alert"]')?.textContent;

// The id of a row is that of its tree and the row's own ending, so that two trees in a page share none.
export const rowOf = (n: number) => `[id$="-Session-${sessionId(n)}"]`;
export const headingOf = (id: string) => `[id$="-Workspace-${id}"]`;

export const offline = { _tag: "Offline", reason: "not connected to pico/server yet" } as const;
export const dropped = { ...offline, mayHaveRun: true } as const;

export const idle = { running: false, needsUser: false };
export const archived = (session: string) => ({ _tag: "Archived", session, seq: 1 });

// pico/loop/archive as pico answers it: the session's state says archived from then on.
type Row = {
  readonly session: SessionId;
  readonly running: boolean;
  readonly paused?: boolean;
  readonly needsUser: boolean;
  archived?: boolean;
};

export const archiving = (daemon: Double, states: Array<Row>) => {
  daemon.answer("pico/loop/archive", (input) =>
    Effect.gen(function* () {
      for (const row of states)
        if (row.session === input["session"]) row.archived = input["archived"] === true;
      yield* daemon.set.states(states as never);
      return archived(String(input["session"]));
    }),
  );
};

export const withSessions = (dialog: FolderDialog | null = null) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDoubleWith(dialog);
    yield* daemon.set.workspaces([demo]);
    yield* daemon.set.members(demo.id, [s0, s1]);
    yield* daemon.set.titles([titled(s0), titled(s1)]);
    const states: Array<Row> = [
      { session: s0, ...idle },
      { session: s1, ...idle },
    ];
    yield* daemon.set.states(states);
    archiving(daemon, states);
    const element = yield* show(daemon.layer);
    yield* settled(() => treeOf(element).length > 0 && treeOf(element)[0]?.length === 3);
    return { daemon, element, states };
  });
