import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

export { titleKind } from "./entry.ts";
export { titleIn, titleOf } from "./title.ts";

export const TitlesApi = Plugin.api("pico/titles", {
  actions: {
    list: Action.define({
      description:
        "Stream every session's title, ordered by session id. The first item is the current list; after a session is made or deleted, or gets its title, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between. A title is the one a model wrote from the session's first exchange when a client of pico/server started the session, which is stored once and never changes; until then, or for any other session, it is the first line with text of the session's first input that is not a notice, or how many images that input has when it has no text, and later inputs never change it. It is null until that input is written, and at most 1000 characters long.",
      stream: true,
      output: Schema.Array(
        Schema.Struct({ session: SessionId, title: Schema.NullOr(Schema.String) }),
      ),
    }),
  },
});
