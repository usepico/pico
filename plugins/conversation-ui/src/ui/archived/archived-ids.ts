import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";

// Saved by the window, so that an archived conversation shows its notice while pico is away. A session
// whose state is not known shows none.
export class ArchivedIds extends Query.StreamService<ArchivedIds>()(
  "pico/conversation-ui/ArchivedIds",
  { success: Schema.Array(SessionId), persist: true },
) {}

export const archivedIds = ArchivedIds.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      daemon.subscribe(LoopApi.actions.states, {}).pipe(
        Stream.map((states) =>
          states.filter(({ archived }) => archived).map(({ session }) => session),
        ),
        Stream.changes,
        Stream.catch(() => Stream.never),
      ),
  ),
);
