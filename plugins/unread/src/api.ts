import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";

const Read = Schema.TaggedStruct("Read", { through: Seq });
const NoSession = Schema.TaggedStruct("NoSession", {});

export const Mark = Schema.Literals(["needs you", "paused", "running", "failed", "unread"]);
export type Mark = typeof Mark.Type;

export const UnreadApi = Plugin.api("pico/unread", {
  actions: {
    read: Action.define({
      description:
        "Report that the user has seen the session's entries up to and including seq through, on any device. Report only when the user can see them: the window is in front and the content is scrolled into view; a client that reports when it opens a session clears marks nobody has looked at. There is one position for each session, shared by every device, and it only moves forward: a through at or below the position changes nothing, and one above the session's newest entry counts as that entry, so a position never hides what the user has not seen yet. Answers Read with the readThrough that list shows for the session now, which is never below the seq pico/unread took when it first ran, and NoSession, keeping nothing, when the session has no entry: it does not exist, a delete of it has begun, or pico/transcript made it and nothing was written to it. Seeing the question of a session that needs the user moves the position but does not clear that mark; only an input that is not a notice does.",
      input: Schema.Struct({ session: SessionId, through: Seq }),
      output: Schema.Union([Read, NoSession]),
    }),
    list: Action.define({
      description:
        "Stream the sessions that have a mark, in no set order. The first item is the current list; after a mark or a position changes, the next item is the whole new list, and a change that leaves the list as it was sends none. A reader that falls behind gets the newest list, not each list in between. A session whose mark is null has no row, and so has an archived one. The mark is the first that fits: needs you, when a tool asked the user and no input that is not a notice has come since; paused, while a run is open that pico/loop holds back in this start until a message comes, as pico/loop/states says; running, while a run is open; failed, when the newest run ended Failed after readThrough; unread, when it ended after readThrough and was not Interrupted. readThrough is the position, at least the seq pico/unread took when it first ran, so that sessions which ended before it count as read; a session that ends while this plugin is off is unread once it is on again. A client that needs only whether a session runs or waits for the user reads pico/loop/states, which works while pico/unread is off.",
      stream: true,
      output: Schema.Array(Schema.Struct({ session: SessionId, mark: Mark, readThrough: Seq })),
    }),
  },
});
