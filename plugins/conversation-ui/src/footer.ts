import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiHook } from "@usepico/ui/client";

// A footer item's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Footer = Schema.Struct({
  type: ActionName,
  under: Schema.optionalKey(Schema.Literals(["message", "pager"])),
});
export type Footer = typeof Footer.Type;

const outsideOwnItems = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Footer>>): string | undefined => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added an item of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((p) => p.type === type) !== at);
  return repeated === undefined ? undefined : `lists the item type ${repeated.type} twice`;
};

export const Footers = UiHook.define({
  description:
    'The items of the footer under each assistant text, left to right, and those with under set to "message", which show under each message of the user instead, at its right edge: on hover or keyboard focus with a pointer, and always on a touch screen, and those with under set to "pager", which show in the same row, after those of "message", at all times, for a control that must stay in sight. A pager item also stands once at the end of a conversation whose last message was taken back and not replaced, with the seq 0 and no text, where it has no message to stand under. While the row of a message holds an edit or an unsent message that failed, the composer of that slot draws the row itself, with the pager item of the hook in it, and the footer of the message is not drawn. The value starts empty; pico/conversation-ui\'s own init handler puts its copy and time items in it. A handler may keep, reorder or drop any item, and adds items only of types under its own plugin name, such as acme/speech-ui/read-aloud for acme/speech-ui; a handler that adds an item of another plugin\'s type, lists a type twice, throws or returns items the schema rejects is skipped. The hook runs again when the UI plugins change, not once for each text. Each item shows by the FooterView of its type, which gets the session, seq, the seq of the reply\'s entry that all texts of one reply share, or of the user\'s input for an item under a message, text, the Markdown source of that text, or the text of the message, at, when the reply or message was stored in milliseconds since the epoch, and last, which is true for the last text of a run that has ended and false for every other text, such as a text while its run goes on, and for every message. A notice has no footer. A FooterView that has nothing to show renders an empty span, and takes no room; any other element, even an empty one, counts as an item. A footer whose items all render an empty span takes no room under its text, once the list has arrived. The footer is drawn after the row\'s RowView and not inside it, so a plugin that replaces that view keeps the footer.',
  value: Schema.Array(Footer),
  onFailure: "skip",
  check: outsideOwnItems,
});

declare const FooterViewType: unique symbol;
export interface FooterViewOf<T extends string> {
  readonly [FooterViewType]: T;
  readonly key: `feature/${T}/footer-view`;
}

const footerViewOf = <T extends string>(type: T) =>
  Feature.Service<FooterViewOf<T>>()(`${type}/footer-view`, {
    props: Schema.Struct({
      session: SessionId,
      seq: Seq,
      text: Schema.String,
      at: Schema.Finite,
      last: Schema.Boolean,
    }),
  });

const footerViews = new Map<string, unknown>();

export const FooterView = <const T extends string>(type: T): ReturnType<typeof footerViewOf<T>> => {
  const known = footerViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof footerViewOf<T>>;
  const view = footerViewOf(type);
  footerViews.set(type, view);
  return view;
};
