import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

const Changed = Schema.TaggedStruct("Changed", {});
const Unchanged = Schema.TaggedStruct("Unchanged", {});
const NoSession = Schema.TaggedStruct("NoSession", {});

export const PinsApi = Plugin.api("pico/pins", {
  actions: {
    pin: Action.define({
      description:
        "Set whether a session is pinned, on every device. Pinned sessions keep the order of their pins, oldest first. Pinning a pinned session keeps its place, and a session that is unpinned and pinned again goes to the end. Answers Changed when the call changed the pins; Unchanged, writing nothing, when the session already was in that state; and NoSession when the session has no entry: it does not exist, a delete of it has begun, or pico/transcript made it and nothing was written to it. An archived session can be pinned, and keeps its pin while it is archived.",
      input: Schema.Struct({ session: SessionId, pinned: Schema.Boolean }),
      output: Schema.Union([Changed, Unchanged, NoSession]),
    }),
    list: Action.define({
      description:
        "Stream the pinned sessions, oldest pin first, archived ones included. The first item is the current list; after a pin or an unpin, the next item is the whole new list, and a change that leaves the list as it was sends none. A reader that falls behind gets the newest list, not each list in between. A session is in the list until it is unpinned or deleted, whether or not it is archived. A client that keeps a saved copy of the list waits for this first item before it draws from the copy, because another device may have changed the pins meanwhile; it draws from the copy at the start only when this first item does not come soon. While pico/pins is off a call to list fails, and a client draws no pins.",
      stream: true,
      output: Schema.Array(SessionId),
    }),
  },
});
