import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@pico/kernel-api";
import { Seq, type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { newEntry, type RunEnd } from "./entry.ts";

const kinds = (values: readonly [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const runMarks = kinds(["run-start", "run-end"]);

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

const decodeSeen = Schema.decodeUnknownEffect(Schema.Struct({ seen: Seq }));

export const firstInputAfter = (session: SessionId, after: Seq | null | undefined) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      ...(after == null ? {} : { after }),
      where: kinds(["input"]),
      limit: 1,
    }),
    ({ entries: [input], last }) => ({ input: input?.seq, last }),
  );

export const firstUnreadInput = (session: SessionId, since?: Seq) =>
  Effect.gen(function* () {
    const {
      entries: [result],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      ...(since === undefined ? {} : { after: since }),
      where: kinds(["model-result"]),
      order: "desc",
      limit: 1,
    });
    const seen = result === undefined ? since : (yield* decodeSeen(result.data)).seen;
    return yield* firstInputAfter(session, seen);
  });

export const hasWaitingInputAfter = (session: SessionId, start: Seq) =>
  Effect.map(firstUnreadInput(session, start), ({ input }) => input !== undefined);

export const endOpenRun = <E = never, R = never>(
  session: SessionId,
  end: RunEnd,
  options: {
    readonly only?: Seq;
    readonly waiting?: (start: Seq) => Effect.Effect<boolean, E, R>;
  } = {},
) =>
  Effect.gen(function* () {
    while (true) {
      const open = yield* openRunOf(session);
      if (open.start === undefined || (options.only !== undefined && open.start !== options.only))
        return { _tag: "NoOpenRun", last: open.last } as const;
      const waiting = options.waiting === undefined ? false : yield* options.waiting(open.start);
      const answer = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: waiting ? [newEntry.runEnd(end), newEntry.runStart] : [newEntry.runEnd(end)],
        expect: { last: open.last },
      });
      if (answer._tag === "Conflict") continue;
      const [seq, next] = answer._tag === "Written" ? answer.seqs : [];
      return seq === undefined
        ? ({ _tag: "NoOpenRun", last: open.last } as const)
        : ({ _tag: "Ended", start: open.start, seq, next } as const);
    }
  });
