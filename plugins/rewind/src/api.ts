import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";

export { hiddenFrom, markerKind, rangesOf } from "./hidden.ts";

const Rewound = Schema.TaggedStruct("Rewound", { seq: Seq });
const Busy = Schema.TaggedStruct("Busy", {});
const NotAnInput = Schema.TaggedStruct("NotAnInput", {});
const Hidden = Schema.TaggedStruct("Hidden", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const RewindApi = Plugin.api("pico/rewind", {
  actions: {
    to: Action.define({
      description:
        "Rewind a session to before one of its inputs: its later model requests leave out that input and every entry after it up to this call, while the transcript keeps them. Writes a rewind entry and answers Rewound with its seq. Answers Busy while the session has an open run, which pico/loop/interrupt ends; NotAnInput when the session has no input at that seq; and Hidden when an earlier rewind already left that input out, as on a repeated call. These write nothing.",
      input: Schema.Struct({
        session: SessionId,
        input: Seq.annotate({
          description: "The input's seq, as pico/loop/send answered it",
        }),
      }),
      output: Schema.Union([Rewound, Busy, NotAnInput, Hidden, NoSession]),
    }),
  },
});
