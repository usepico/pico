import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { RewindApi } from "./api.ts";
import { hides, marker, markerKind, rangesOf, shown } from "./hidden.ts";

const kinds = (values: readonly [string, ...Array<string>]) =>
  ({ _tag: "In", field: "kind", values }) as const;

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

const markersOf = (session: SessionId) =>
  Effect.gen(function* () {
    const markers: Array<{ readonly seq: Seq; readonly kind: string; readonly data: unknown }> = [];
    while (true) {
      const after = markers.at(-1)?.seq;
      const page = yield* read({
        session,
        where: kinds([markerKind]),
        ...(after === undefined ? {} : { after }),
      });
      if (page.entries.length === 0) return markers;
      markers.push(...page.entries);
    }
  });

const rewindTo = (session: SessionId, input: Seq) =>
  Effect.gen(function* () {
    while (true) {
      if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
        return { _tag: "NoSession" } as const;
      const {
        entries: [mark],
        last,
      } = yield* read({ session, where: kinds(["run-start", "run-end"]), order: "desc", limit: 1 });
      if (mark?.kind === "run-start") return { _tag: "Busy" } as const;
      const {
        entries: [found],
      } = yield* read({
        session,
        where: kinds(["input"]),
        before: Seq.make(input + 1),
        order: "desc",
        limit: 1,
      });
      if (found?.seq !== input) return { _tag: "NotAnInput" } as const;
      if (hides(rangesOf(yield* markersOf(session)), input)) return { _tag: "Hidden" } as const;
      const written = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [marker(input)],
        expect: { last },
      });
      if (written._tag === "Conflict") continue;
      if (written._tag === "NoSession") return written;
      const [seq] = written._tag === "Written" ? written.seqs : [];
      if (seq === undefined) return yield* Effect.die("the transcript wrote no rewind entry");
      return { _tag: "Rewound", seq } as const;
    }
  });

export const rewind = Plugin.define(RewindApi, {
  requires: [TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => Effect.succeed({ ...request, entries: shown(request.entries) }),
        { stage: "filter" },
      );
      return { to: { run: ({ session, input }) => rewindTo(session, input) } };
    }),
});

export default rewind;
