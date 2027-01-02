import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, EntriesFailed } from "@usepico/ui/client";
import { ConversationUi, Row } from "../../api.ts";
import { seedRows } from "../../rows.ts";
import { HeldEntries } from "./held-entries.ts";
import { withCwd } from "../workspaces.ts";

export class Rows extends Query.StreamService<Rows>()("pico/conversation-ui/Rows", {
  args: { session: SessionId },
  success: Schema.Struct({
    rows: Schema.Array(Row),
    through: Schema.NullOr(Seq),
    // Whether the rows are the conversation the model reads, not an older version or an edit.
    live: Schema.Boolean,
    // Whether the conversation ends at a place whose messages were taken back, which a pager at the end shows.
    tail: Schema.Boolean,
  }),
  error: EntriesFailed,
}) {}

// The session's entries as seed rows, run through the rows hook each time entries arrive, each time
// the content of a steps row does, and each time the UI plugins change. Once the hook has run, each
// assistant row gets the session's working directory as the base of its links, null until pico lists the
// session, which a draft's session first is once its first message is sent. through is the newest seq among the
// entries the rows were made from.
export const rows = Rows.toLayer(
  Effect.gen(function* () {
    const held = yield* HeldEntries;
    const daemon = yield* Daemon;
    const runRows = yield* ConversationUi.hooks.rows.runner;
    return ({ session }: { readonly session: SessionId }) =>
      Stream.suspend(() => {
        let through: Seq | null = null;
        let live = true;
        let tail = false;
        const seeds = Stream.map(held.of(session), (line) => {
          const { entries } = line;
          through = entries.at(-1)?.seq ?? null;
          live = line.live;
          tail = line.tail !== null;
          return seedRows(entries);
        });
        return withCwd(daemon, session, runRows(seeds)).pipe(
          Stream.map((rows) => ({ rows, through, live, tail })),
        );
      });
  }),
);
