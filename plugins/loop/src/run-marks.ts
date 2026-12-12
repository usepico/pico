import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";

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
