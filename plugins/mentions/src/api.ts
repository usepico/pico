import * as Schema from "effect/Schema";
import { Hook, Plugin } from "@usepico/kernel-api";

export { namedMentions, parseMentions, writeMention } from "./marker.ts";

export const Mention = Schema.Struct({
  type: Schema.String,
  id: Schema.String,
  text: Schema.NullOr(Schema.String),
});

export const MentionsApi = Plugin.api("pico/mentions", {
  hooks: {
    expand: Hook.define({
      description:
        "Collects the text a mention marker stands for. A marker in a message is [@name](mention:<type>?id=<id>), where a type is `<plugin name>/<name>`, such as acme/tickets/ticket, and its plugin owns it. pico/mentions runs this hook for each model request that holds markers, once for each owning plugin that is on for the session, concurrently, and only that plugin's handlers run. The value holds the distinct markers of that plugin, each as { type, id, text: null } with the id decoded. Set text on the items of your types and return every item. The model reads text in a <mention> block after the message, so give a short reference, such as an absolute path or the ticket's URL, never the content: pico/fold keeps every message in context as written. Nothing is stored. Each request expands every marker again, so the same marker must always give the same text. Answer from the type and id alone, with no file content, state, clock or check that the target exists, or old messages change and the provider's prompt cache is lost. Answer at once: the handlers of one plugin together have 5 seconds, and a plugin over that loses all its markers. A marker stays as written, and the rest of its message is unchanged, when its plugin is off, a handler fails, the item keeps text null, or the type is unknown. Notices are not expanded. A handler that does not own an item's type leaves it alone.",
      value: Schema.Array(Mention),
      onFailure: "skip",
    }),
  },
});
