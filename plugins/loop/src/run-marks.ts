import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { newEntry, type RunEnd } from "./entry.ts";

const runMarks = { _tag: "In", field: "kind", values: ["run-start", "run-end"] } as const;

export const openRunOf = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, where: runMarks, order: "desc", limit: 1 }),
    ({
      entries: [mark],
      last,
    }): { readonly start: Seq | undefined; readonly last: Seq | null } => ({
      start: mark?.kind === "run-start" ? mark.seq : undefined,
      last,
    }),
  );

export const endOpenRun = (session: SessionId, end: RunEnd, only?: Seq) =>
  Effect.gen(function* () {
    while (true) {
      const open = yield* openRunOf(session);
      if (open.start === undefined || (only !== undefined && open.start !== only)) return undefined;
      const answer = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [newEntry.runEnd(end)],
        expect: { last: open.last },
      });
      if (answer._tag === "Conflict") continue;
      const [seq] = answer._tag === "Written" ? answer.seqs : [];
      return seq === undefined ? undefined : { start: open.start, seq };
    }
  });
