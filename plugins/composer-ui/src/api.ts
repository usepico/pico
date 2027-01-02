import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export { Popup as PopupHandler, type Opened, type PopupImpl, type Row } from "./key.ts";

export const ComposerUiApi = Plugin.api("pico/composer-ui", {});

export const ComposerEvent = UiSchema.TaggedEnum({ NeedsWorkspace: { ask: Schema.Int } });

export const WorkspaceAnswer = Schema.Struct({
  ask: Schema.Int,
  outcome: Schema.Literals(["chosen", "withdrawn"]),
});

export class Composer extends Feature.Service<Composer>()("pico/composer-ui/composer", {
  props: Schema.Struct({ session: SessionId, answer: Schema.optionalKey(WorkspaceAnswer) }),
  events: ComposerEvent,
}) {}

export class MessageText extends Feature.Service<MessageText>()("pico/composer-ui/message-text", {
  props: Schema.Struct({ text: Schema.String }),
}) {}

// A panel's or row item's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Panel = Schema.Struct({ type: ActionName });
export type Panel = typeof Panel.Type;

export const Popup = Schema.Struct({ type: ActionName });
export type Popup = typeof Popup.Type;

export const itemTypes = {
  attach: ActionName.make("pico/composer-ui/attach"),
  model: ActionName.make("pico/composer-ui/model"),
  send: ActionName.make("pico/composer-ui/send"),
};

export const RowItem = Schema.Struct({
  type: ActionName,
  side: Schema.Literals(["left", "right"]),
});
export type RowItem = typeof RowItem.Type;

// Starts a session in no workspace with this text as its first message, as the composer does when its send
// button is pressed, once when it is shown: show it with a new key for each start. Started arrives when the
// message has left, or with sent false when it waits in the session's field because no model is chosen yet.
export const SessionStarterEvent = UiSchema.TaggedEnum({
  Started: { session: SessionId, sent: Schema.Boolean },
});

export class SessionStarter extends Feature.Service<SessionStarter>()(
  "pico/composer-ui/session-starter",
  {
    props: Schema.Struct({ text: Schema.String }),
    events: SessionStarterEvent,
  },
) {}

export const SendState = Schema.Literals(["Send", "Stop", "Stopping"]);
export type SendState = typeof SendState.Type;

export const SendEvent = UiSchema.TaggedEnum({ Pressed: {} });

export class SendButton extends Feature.Service<SendButton>()("pico/composer-ui/send-button", {
  props: Schema.Struct({
    session: SessionId,
    state: SendState,
    empty: Schema.Boolean,
    disabled: Schema.Boolean,
    describedBy: Schema.optionalKey(Schema.String),
  }),
  events: SendEvent,
}) {}

export const AttachEvent = UiSchema.TaggedEnum({
  Chosen: { files: Schema.Array(Schema.instanceOf(File)) },
});

export class AttachButton extends Feature.Service<AttachButton>()(
  "pico/composer-ui/attach-button",
  {
    props: Schema.Struct({ session: SessionId, accept: Schema.String }),
    events: AttachEvent,
  },
) {}

const outsideOwnTypes =
  (noun: string) =>
  ({ plugin, input, output }: UiHook.Ran<ReadonlyArray<{ readonly type: string }>>) => {
    const known = new Set(input.map(({ type }) => type));
    const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
    if (added !== undefined)
      return `added a ${noun} of type ${added.type}, which is outside ${plugin}/`;
    const repeated = output.find(({ type }, at) => output.findIndex((p) => p.type === type) !== at);
    return repeated === undefined ? undefined : `lists the ${noun} type ${repeated.type} twice`;
  };

export const Panels = UiHook.define({
  description:
    "The panels a composer shows above its message field, in order. The value starts empty. A handler may keep, reorder or drop any panel, and adds panels only of types under its own plugin name, such as acme/notes-ui/card for acme/notes-ui; a handler that adds a panel of another plugin's type, lists a type twice, throws or returns panels the schema rejects is skipped. Each panel shows by the PanelView of its type, which tells the composer by its events whether it takes the message field's place. A panel that takes the place emits Takes, and Gives when it stops. It tells which when it starts, since the composer may still count an earlier panel of its type. The draft, the unsent messages and the refusals stay in view. Gives moves no focus: when the element that had the focus goes away with the panel, the window gives the focus to the element with data-focus-heir of the tab, else to its data-autofocus one, which is the message field once it is back. A panel that wants the focus when it takes the place puts data-focus-heir on the element that should have it, with tabindex=-1 if it is not a control.",
  value: Schema.Array(Panel),
  onFailure: "skip",
  check: outsideOwnTypes("panel"),
});

export const Popups = UiHook.define({
  description:
    "The popups a composer may open over its message field, in order, each as { type }. The value starts empty. A handler may keep, reorder or drop any popup, and adds popups only of types under its own plugin name, such as acme/notes-ui/words for acme/notes-ui; a handler that adds a popup of another plugin's type, lists a type twice, throws or returns popups the schema rejects is skipped. The plugin that owns a type provides its popup with `PopupHandler(type).toLayer({ open, rows })` in the `features` of its UI plugin. `open({ text, caret })` runs in the task of each change of the text, the caret or the focus, and answers at once `{ from, to, query, next }` or null: `[from, to)` is the range of `text` that a pick replaces, `query` is what the user typed to ask for the list, and `next` is the character of `text` at `to`, or \"\" at its end. Offsets count UTF-16 code units of the draft's text, which holds a mention as its marker. The first popup in the list whose `open` answers a range owns the list for it. `rows(opened, session)` answers a Stream that never fails of whole lists of rows `{ id, label, detail?, group?, text?, marks? }`, each replacing the one before, and the next range interrupts it. A row with `text` can be picked, which replaces `[from, to)` with that text; a row without `text` is a line of information that the list shows and never picks. `marks` are the [from, to) UTF-16 ranges of `label` to draw bold and underlined, in order and apart. The composer draws the rows as a listbox in the order given, with a heading each time `group` changes, and owns Up, Down, Enter, Tab and Escape while the list shows. Enter and Tab pick the active row, and a key that comes before the first answer for its range waits for it: Enter sends the text when the answer holds no row to pick or 1 second passes, and Tab then does nothing. Once rows show, the active row stays the same row, found by its `id`, when a later list arrives, until the user moves it or the range changes, so give a row the same `id` in every list. Typing, a click or a pick cancels a waiting key. After a change of the range the earlier rows stay, unpickable, until the answer comes or 200 ms pass, and the list then says it is loading. Escape closes the list until the range ends. A popup that throws, answers a range outside the text or sends rows the schema rejects or marks outside the label is skipped from then on, with one warning that names its plugin.",
  value: Schema.Array(Popup),
  onFailure: "skip",
  check: outsideOwnTypes("popup"),
});

export const RowItems = UiHook.define({
  description:
    "The items of the row under a composer's message field, each as { type, side }: side is left or right, and the items of a side show in list order, the left ones from the left edge and the right ones to the right edge. The value starts with pico's own items, attach and model on the left and send on the right, in the ids of `itemTypes`. A handler may keep, reorder, move to the other side or drop any item, and adds items only of types under its own plugin name, such as acme/notes-ui/count for acme/notes-ui; a handler that adds an item of another plugin's type, lists a type twice, throws or returns items the schema rejects is skipped. An item shows by the ItemView of its type, except pico's own, which show by the Features AttachButton, the model picker of pico/models-ui and SendButton; a plugin restyles one by replacing its Feature. A row without a send item keeps Enter in the field as the way to send, and shows pico's send button at the right end while a run can be stopped. An ItemView that has nothing to show renders an empty span, and takes no room; any other element, even an empty one, counts as an item. An item that changes side is drawn again and loses the focus it had. In a row too narrow for its items, a model picker on the left shortens its name to about 4rem and then items of the left move to a further line. The right side moves to a further line as a whole, at the right edge, before a model picker in it shortens its name, and breaks into lines only when it alone is too wide. The row gives an item at most the composer's width. A view whose content cannot shrink to that width sticks out of the composer, so a view lets its text wrap or end in an ellipsis and sets no wider min-width. A composer opened after the hook answered draws the last answer until the hook answers for it.",
  value: Schema.Array(RowItem),
  onFailure: "skip",
  check: outsideOwnTypes("row item"),
});

// Takes: the panel is shown in place of the message field, which stays away until every panel that
// took the place has given it back. Gives: the panel no longer takes the place.
export const PanelEvent = UiSchema.TaggedEnum({
  Takes: {},
  Gives: {},
});

declare const PanelViewType: unique symbol;
export interface PanelViewOf<T extends string> {
  readonly [PanelViewType]: T;
  readonly key: `feature/${T}/panel-view`;
}

const panelViewOf = <T extends string>(type: T) =>
  Feature.Service<PanelViewOf<T>>()(`${type}/panel-view`, {
    props: Schema.Struct({ session: SessionId }),
    events: PanelEvent,
  });

const panelViews = new Map<string, unknown>();

// The Feature that draws a panel of this type. The plugin that owns the type provides it.
export const PanelView = <const T extends string>(type: T): ReturnType<typeof panelViewOf<T>> => {
  const known = panelViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof panelViewOf<T>>;
  const view = panelViewOf(type);
  panelViews.set(type, view);
  return view;
};

declare const ItemViewType: unique symbol;
export interface ItemViewOf<T extends string> {
  readonly [ItemViewType]: T;
  readonly key: `feature/${T}/item-view`;
}

const itemViewOf = <T extends string>(type: T) =>
  Feature.Service<ItemViewOf<T>>()(`${type}/item-view`, {
    props: Schema.Struct({ session: SessionId }),
  });

const itemViews = new Map<string, unknown>();

export const ItemView = <const T extends string>(type: T): ReturnType<typeof itemViewOf<T>> => {
  const known = itemViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof itemViewOf<T>>;
  const view = itemViewOf(type);
  itemViews.set(type, view);
  return view;
};

export const ComposerUi = UiPlugin.api("pico/composer-ui", {
  features: [Composer, MessageText, SendButton, AttachButton, SessionStarter],
  hooks: { panels: Panels, row: RowItems, popups: Popups },
});
