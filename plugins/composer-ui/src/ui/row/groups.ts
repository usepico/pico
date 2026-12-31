import type * as Html from "effect/ui/html/Html";
import { ModelPicker } from "@usepico/models-ui/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  AttachButton,
  ItemView,
  itemTypes,
  type RowItem,
  SendButton,
  type SendState,
} from "../../api.ts";
import { accept } from "../attaching.ts";
import styles from "../composer.module.css";
import { attachMarkup, sendMarkup } from "./markup.ts";
import { Guard, sendStateAttribute } from "./pressing.ts";

// The left and the right group of the row. Pico's send button shows in a row that lists none for as long as a run
// can be stopped, and the send and attach views are drawn again for another session so that a press or a file
// they emit late cannot reach it.
export const rowGroups = <M>(
  h: Html.H<M>,
  {
    items,
    session,
    button,
    sendProps,
    pressed,
    attached,
    reported,
  }: {
    readonly items: ReadonlyArray<RowItem>;
    readonly session: SessionId;
    readonly button: SendState;
    readonly sendProps: typeof SendButton.props.Type;
    readonly pressed: M;
    readonly attached: (files: ReadonlyArray<File>) => M;
    readonly reported: (problem: string | null) => M;
  },
) => {
  const shown =
    button === "Send" || items.some(({ type }) => type === itemTypes.send)
      ? items
      : [...items, { type: itemTypes.send, side: "right" as const }];
  const view = ({ type }: RowItem) => {
    if (type === itemTypes.attach)
      return AttachButton.render(h, {
        key: `${type}/${session}`,
        props: { session, accept },
        onEmit: { Chosen: ({ files }) => attached(files) },
        fallback: () => attachMarkup(h, accept, attached),
      });
    if (type === itemTypes.model)
      return ModelPicker.render(h, {
        key: type,
        props: { session },
        onEmit: ({ problem }) => reported(problem),
        fallback: () => h.span(),
      });
    if (type === itemTypes.send)
      return SendButton.render(h, {
        key: `${type}/${session}`,
        props: sendProps,
        onEmit: { Pressed: () => pressed },
        fallback: () => sendMarkup(h, sendProps, pressed),
      });
    return ItemView(type).render(h, { key: type, props: { session }, fallback: () => h.span });
  };
  const item = (listed: RowItem) => {
    const wrapper = h.div
      .key(listed.type)
      .class(listed.type === itemTypes.model ? `${styles.item} ${styles.model}` : styles.item);
    return listed.type === itemTypes.send
      ? wrapper.attr(sendStateAttribute, button).onMount(Guard()).children(view(listed))
      : wrapper.children(view(listed));
  };
  return [
    h.div.class(styles.left).children(...shown.filter(({ side }) => side === "left").map(item)),
    h.div.class(styles.right).children(...shown.filter(({ side }) => side === "right").map(item)),
  ];
};
