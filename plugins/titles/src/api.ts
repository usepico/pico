import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

export { titleKind } from "./entry.ts";
export { bounded } from "@usepico/loop/api";
export { titleIn, titleOf } from "./title.ts";

const Title = Schema.String.check(
  Schema.makeFilter((title: string) => title.trim() !== "", { expected: "a title with text" }),
);

export const TitlesApi = Plugin.api("pico/titles", {
  actions: {
    set: Action.define({
      description:
        "Give a session the title a caller chose, such as the one a model gave the child session it started. The title is trimmed, each line break becomes one space, and it is cut to 60 characters, like a title a model writes. Answers Set with the stored title. Answers AlreadyTitled, writing nothing, when the session has a stored title: it never changes, so a repeated call is safe. Answers NoSession when the session does not exist.",
      input: Schema.Struct({ session: SessionId, title: Title }),
      output: Schema.Union([
        Schema.TaggedStruct("Set", { title: Schema.String }),
        Schema.TaggedStruct("AlreadyTitled", {}),
        Schema.TaggedStruct("NoSession", {}),
      ]),
    }),
    list: Action.define({
      description:
        "Stream every session's title, ordered by session id. The first item is the current list; after a session is made or deleted, or gets its title, the next item is the whole new list. A reader that falls behind gets the newest list, not each list in between. A title is the one a model wrote from the session's first exchange when a client of pico/server started the session, or the one a caller gave with set, which is stored once and never changes; until then, or for any other session, it is the first line with text of the session's first input that is not a notice, without its Markdown marks (a mention is its label, `**login**` is login, and `__init__.py`, `*.ts` and backslashes outside a link label stay as typed), or how many images that input has when it has no text, and later inputs never change it. It is null until that input is written, and at most 1000 characters long.",
      stream: true,
      output: Schema.Array(
        Schema.Struct({ session: SessionId, title: Schema.NullOr(Schema.String) }),
      ),
    }),
  },
});
