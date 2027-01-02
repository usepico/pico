import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import { PanelView } from "@usepico/composer-ui/api";
import { Action, ActionName, Plugin } from "@usepico/kernel-api";
import { ImageRef } from "@usepico/images/api";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { Footers, FooterView } from "./footer.ts";

export { duration } from "./duration.ts";
export { Footer, Footers, FooterView, type FooterViewOf } from "./footer.ts";

export const ConversationUiApi = Plugin.api("pico/conversation-ui", {
  actions: {
    outline: Action.define({
      description:
        "Stream one session's entries for a client that shows the conversation with its thinking and tool work closed, as arrays in seq order, each seq once: first the stored entries after the seq in after, or all of them without after, up to 1000 in an array and at least one array, which is empty when there are none, then the entries committed since the last array. Three kinds are shortened. The data of a model-result reply is only _tag, content and, when it has some, embeds, where a thinking part has no text and a call part only its id and name. The data of a tool-result is only call and failed. The data of an input with notice true, when its text has more than blank lines after its first line with text, is only from, notice, images when it has some, and firstLine, that first line as it is in the text; its text is absent. An input with notice true and no more than that line, and every input without notice, is whole. A field left out is absent, so one that is there and empty is empty in the transcript too. Every other entry, a kind pico/loop does not write included, is as pico/transcript/follow delivers it. Fetch what was left out with details. Ends when the session is deleted, and at once, without an array, when no session has this id. To learn that a session is deleted, use gone.",
      stream: true,
      input: Schema.Struct({ session: SessionId, after: Schema.optionalKey(Seq) }),
      output: Schema.Array(Entry),
    }),
    details: Action.define({
      description:
        "Answer the entries of one session with the given seqs in full, in seq order, less native, the copy of a reply that only its model provider reads. A seq the session does not hold is left out of the answer. An entry never changes, so an answer can be kept.",
      input: Schema.Struct({ session: SessionId, seqs: Schema.NonEmptyArray(Seq) }),
      output: Schema.Array(Entry),
    }),
    gone: Action.define({
      description:
        "Stream which of the given sessions no longer exist, for a client that keeps copies of sessions and deletes a copy with its session. The first array holds those already deleted and comes only when there are some; then each array holds those deleted since. Each id comes once. An archived session still exists. A client that was away learns what it missed by sending every id it holds each time it connects.",
      stream: true,
      input: Schema.Struct({ sessions: Schema.Array(SessionId) }),
      output: Schema.Array(SessionId),
    }),
  },
});

// A row's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Row = Schema.Struct({
  key: Schema.String,
  type: ActionName,
  seqs: Schema.Array(Seq),
  data: Schema.Json,
});
export type Row = typeof Row.Type;

// The data of a seed row: the entry it stands for, less its seq, which the row's seqs hold, and its
// session.
export const SeedData = Schema.Struct({
  kind: Schema.String,
  key: Schema.NullOr(Schema.String),
  at: Schema.Finite,
  data: Schema.Json,
});

const outsideOwnTypes = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Row>>): string | undefined => {
  const id = ({ key, type }: Row) => `${key}\0${type}`;
  const left = new Map<string, number>();
  for (const row of input) left.set(id(row), (left.get(id(row)) ?? 0) + 1);
  // Each output row uses up one input row with its key and type, so a second copy counts as added.
  const added = output.find((row) => {
    const count = left.get(id(row)) ?? 0;
    left.set(id(row), count - 1);
    return count <= 0 && !row.type.startsWith(`${plugin}/`);
  });
  return added === undefined
    ? undefined
    : `added a row of type ${added.type}, which is outside ${plugin}/`;
};

export const Rows = UiHook.define({
  description:
    "The rows a conversation shows, oldest first. The value starts as one row of type pico/conversation-ui/entry for each transcript entry of the session, keyed by its seq, with the entry's kind, key, at and data as its data; pico/conversation-ui's own init handler turns inputs, model results, tool results and switches of the model into its user, notice, assistant, steps, model-switch and run-end rows. A user row has text, images when the message has some, and at, when the message was stored in milliseconds since the epoch. A notice row has the sending plugin's name as from, either the text or, while the outline has left the text after the first line out, only firstLine, and start, the seq of the session's newest entry when the notice's work began, when the notice carries one. The data of model results, tool results and notices starts as pico/conversation-ui/outline sends it, so inside a steps row a thinking row has no text, a tool-call row no input, and its result only failed. Once the user opens that steps row, or a notice row that has firstLine, the hook runs again with its entries as pico/conversation-ui/details answers them: those fields are there, also when they are empty, and the notice row has its text. A handler may keep, change or drop any row, and adds rows only of types under its own plugin name, such as acme/notes-ui/notes for acme/notes-ui; a handler that adds a row of another plugin's type, throws or returns rows the schema rejects is skipped. Each row shows by the RowView of its type, or as one line of text when no plugin provides one. After the hook has run, each assistant row gets a base in its data, the session's working directory, which is what Markdown reads the relative paths of a reply from; the hook does not see it, and a RowView that shows an assistant row with Markdown passes the data on to get it. There is no base until pico lists the session.",
  value: Schema.Array(Row),
  onFailure: "skip",
  check: outsideOwnTypes,
});

declare const RowViewType: unique symbol;
export interface RowViewOf<T extends string> {
  readonly [RowViewType]: T;
  readonly key: `feature/${T}/row-view`;
}

const rowViewOf = <T extends string>(type: T) =>
  Feature.Service<RowViewOf<T>>()(`${type}/row-view`, {
    props: Schema.Struct({ session: SessionId, row: Row }),
  });

const rowViews = new Map<string, unknown>();

// The Feature that draws a row of this type. The plugin that owns the type provides it, and another
// plugin restyles the type by naming this Feature in its replaces.
export const RowView = <const T extends string>(type: T): ReturnType<typeof rowViewOf<T>> => {
  const known = rowViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof rowViewOf<T>>;
  const view = rowViewOf(type);
  rowViews.set(type, view);
  return view;
};

// The attributes a list puts on the element of each row so that a place can find the row of a seq.
export const rowAttributes = ({ type, key, seqs }: Row) => ({
  "data-testid": "conversation-ui/row",
  "data-type": type,
  "data-key": key,
  "data-seqs": seqs.join(" "),
});

export class RowList extends Feature.Service<RowList>()("pico/conversation-ui/row-list", {
  props: Schema.Struct({
    session: SessionId,
    rows: Schema.Array(Row),
    // A row whose first seq is at or after it shows dimmed.
    dimFrom: Schema.optionalKey(Seq),
  }),
}) {}

export class RowFooter extends Feature.Service<RowFooter>()("pico/conversation-ui/row-footer", {
  props: Schema.Struct({ session: SessionId, row: Row }),
}) {}

// A side item's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Side = Schema.Struct({
  type: ActionName,
  side: Schema.Literals(["left", "right"]),
});
export type Side = typeof Side.Type;

const outsideOwnSides = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<Side>>): string | undefined => {
  const known = new Set(input.map(({ type }) => type));
  const added = output.find(({ type }) => !known.has(type) && !type.startsWith(`${plugin}/`));
  if (added !== undefined)
    return `added an item of type ${added.type}, which is outside ${plugin}/`;
  const repeated = output.find(({ type }, at) => output.findIndex((p) => p.type === type) !== at);
  return repeated === undefined ? undefined : `lists the item type ${repeated.type} twice`;
};

export const Sides = UiHook.define({
  description:
    "The strips beside the text of a conversation, each as { type, side }: side is left or right, and the items of a side show in list order from the top. The value starts empty; pico puts nothing there itself. A handler may keep, reorder, move to the other side or drop any item, and adds items only of types under its own plugin name, such as acme/notes-ui/strip for acme/notes-ui; a handler that adds an item of another plugin's type, lists a type twice, throws or returns items the schema rejects is skipped with a warning that names the plugin. Each item shows by the SideView of its type, which gets the session, side, the side of its item, rows, the rows of the conversation after the rows hook, and at, the seq of the first entry of the row at the reading position, or null with no rows. The reading position is, in order: the row a jump by conversationAt landed on, while the conversation still holds it; else, within 80 px of the end, the last row; else the newest row whose top is at or above 24 px below the top of the view; else the first row. Only the rows of the conversation count, not those inside an opened steps row. The places are for narrow strips of marks and small controls, such as a column of ticks; wide content belongs in a Panel or the sidebar. A place is 36 px wide and 8 px from its edge of the conversation's scroll area, above the message field, and runs from 10% of the area's height below its top to max(10%, 64 px) above its foot, which keeps the foot of the area free of strips. A place floats over the area and moves no text, except that the text gives up at most 28 px on a side that shows a strip, and only where the area is narrower than the text column and its gutters. A place catches no pointer events itself, so a strip sets pointer-events: auto on the parts of it that should catch them, such as its whole box, and the text, its selection and the scrollbar stay reachable around the place. A strip opens anything wider than a place inward, away from the edge of its side. Nothing is shown on touch devices, in a Panel narrower than 480 px, or on the page of a new, starting, discarded or deleted session. A SideView that has nothing to show renders an empty span, which takes no room and catches no pointer; any other element counts as a strip, and a side where every strip is an empty span takes no room from the text. The places come after the message field in the document, so the Tab key from the conversation to the field does not pass them. at changes with scrolling, so a SideView keeps what it draws from rows alone apart from what it does at each at.",
  value: Schema.Array(Side),
  onFailure: "skip",
  check: outsideOwnSides,
});

declare const SideViewType: unique symbol;
export interface SideViewOf<T extends string> {
  readonly [SideViewType]: T;
  readonly key: `feature/${T}/side-view`;
}

const sideViewOf = <T extends string>(type: T) =>
  Feature.Service<SideViewOf<T>>()(`${type}/side-view`, {
    props: Schema.Struct({
      session: SessionId,
      side: Schema.Literals(["left", "right"]),
      at: Schema.NullOr(Seq),
      rows: Schema.Array(Row),
    }),
  });

const sideViews = new Map<string, unknown>();

export const SideView = <const T extends string>(type: T): ReturnType<typeof sideViewOf<T>> => {
  const known = sideViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof sideViewOf<T>>;
  const view = sideViewOf(type);
  sideViews.set(type, view);
  return view;
};

// A tool is named by its name, not its action: the action is known only once the result has loaded.
export const ToolEntry = Schema.Struct({ tool: Schema.String, type: ActionName });
export type ToolEntry = typeof ToolEntry.Type;

const outsideOwnViews = ({
  plugin,
  input,
  output,
}: UiHook.Ran<ReadonlyArray<ToolEntry>>): string | undefined => {
  const id = ({ tool, type }: ToolEntry) => `${tool}\0${type}`;
  const known = new Set(input.map(id));
  const added = output.find(
    (entry) => !known.has(id(entry)) && !entry.type.startsWith(`${plugin}/`),
  );
  if (added !== undefined)
    return `added the type ${added.type} for the tool ${added.tool}, which is outside ${plugin}/`;
  const repeated = output.find((entry, at) => output.findIndex((p) => id(p) === id(entry)) !== at);
  return repeated === undefined
    ? undefined
    : `lists the tool ${repeated.tool} with the type ${repeated.type} twice`;
};

export const Tools = UiHook.define({
  description:
    "The views that draw a tool's calls in the conversation, one entry for each tool name. The value starts empty; pico/edit-ui adds its view of edit at init. A tool without an entry is drawn by pico/conversation-ui as the tool's name, its argument and its input and result as text. An entry names the view type, which provides ToolView(type) for the opened call, ToolLine(type) for the line of the call, or both; a type that provides one gets pico/conversation-ui's drawing for the other. The key is the name the model called, and the action behind it is known only once a result has loaded: a ToolView that depends on the shape of the output checks result.action, decodes result.output, and renders ToolContent with its own props for every call it cannot draw. A call through tool_run is drawn by the view of the inner tool, with the inner name and its args as input, and its props also carry through, the call as the model made it (tool_run and its input); ToolContent draws that call, so a view passes its props on unchanged. A handler may keep, drop or reorder any entry, and adds entries only of types under its own plugin name, such as acme/diff-ui/edit for acme/diff-ui; a handler that adds an entry of another plugin's type, lists a tool with the same type twice, throws or returns entries the schema rejects is skipped with a warning that names the plugin. When two entries remain for one tool, the later one shows, and pico/conversation-ui logs a warning naming the tool, both types and the one that shows; a plugin that means to take a tool drops the other entry, and a plugin that means to share it lists one. The hook runs again when the UI plugins change, not once for each call. ToolView is drawn when the call is open and its input has loaded: with result null while the call runs, and once it has finished, only after the result text has loaded. ToolLine holds no controls. It replaces the name and description shown on the button, and pico keeps the button, its accessible name and description, and the chevron.",
  value: Schema.Array(ToolEntry),
  onFailure: "skip",
  check: outsideOwnViews,
});

const ToolResult = {
  failed: Schema.Boolean,
  images: Schema.optionalKey(Schema.Array(ImageRef)),
  action: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(Schema.Json),
};

export const ToolViewProps = Schema.Struct({
  session: SessionId,
  name: Schema.String,
  input: Schema.Json,
  result: Schema.NullOr(Schema.Struct({ ...ToolResult, text: Schema.String })),
  through: Schema.optionalKey(Schema.Struct({ name: Schema.String, input: Schema.Json })),
});

export const ToolLineProps = Schema.Struct({
  session: SessionId,
  name: Schema.String,
  input: Schema.optionalKey(Schema.Json),
  result: Schema.NullOr(Schema.Struct({ ...ToolResult, text: Schema.optionalKey(Schema.String) })),
});

declare const ToolViewType: unique symbol;
export interface ToolViewOf<T extends string> {
  readonly [ToolViewType]: T;
  readonly key: `feature/${T}/tool-view`;
}

declare const ToolLineType: unique symbol;
export interface ToolLineOf<T extends string> {
  readonly [ToolLineType]: T;
  readonly key: `feature/${T}/tool-line`;
}

const toolViewOf = <T extends string>(type: T) =>
  Feature.Service<ToolViewOf<T>>()(`${type}/tool-view`, { props: ToolViewProps });

const toolLineOf = <T extends string>(type: T) =>
  Feature.Service<ToolLineOf<T>>()(`${type}/tool-line`, { props: ToolLineProps });

const toolViews = new Map<string, unknown>();
const toolLines = new Map<string, unknown>();

export const ToolView = <const T extends string>(type: T): ReturnType<typeof toolViewOf<T>> => {
  const known = toolViews.get(type);
  if (known !== undefined) return known as ReturnType<typeof toolViewOf<T>>;
  const view = toolViewOf(type);
  toolViews.set(type, view);
  return view;
};

export const ToolLine = <const T extends string>(type: T): ReturnType<typeof toolLineOf<T>> => {
  const known = toolLines.get(type);
  if (known !== undefined) return known as ReturnType<typeof toolLineOf<T>>;
  const line = toolLineOf(type);
  toolLines.set(type, line);
  return line;
};

export class ToolContent extends Feature.Service<ToolContent>()(
  "pico/conversation-ui/tool-content",
  { props: ToolViewProps },
) {}

export class Conversation extends Feature.Service<Conversation>()(
  "pico/conversation-ui/conversation",
  { props: Schema.Struct({ session: SessionId }) },
) {}

export const Place = Schema.Struct({
  seq: Seq,
  align: Schema.optionalKey(Schema.Literal("start")),
});

export const conversationAt = (place: {
  readonly session: SessionId;
  readonly seq: Seq;
  readonly align?: "start";
}) =>
  ({
    feature: Conversation[Feature.TypeId].name,
    props: Schema.encodeSync(Conversation.props)({ session: place.session }),
    where: "reveal",
    at: Schema.encodeSync(Place)({
      seq: place.seq,
      ...(place.align === undefined ? {} : { align: place.align }),
    }),
  }) satisfies UiPlugin.Opened;

// Each comes once the form is gone and the focus is back where it was before.
export const NewWorkspaceEvent = UiSchema.TaggedEnum({
  Created: { workspace: WorkspaceId },
  Closed: {},
});

export class NewWorkspace extends Feature.Service<NewWorkspace>()(
  "pico/conversation-ui/new-workspace",
  { props: Schema.Struct({}), events: NewWorkspaceEvent },
) {}

export const rowTypes = {
  entry: "pico/conversation-ui/entry",
  user: "pico/conversation-ui/user",
  notice: "pico/conversation-ui/notice",
  assistant: "pico/conversation-ui/assistant",
  steps: "pico/conversation-ui/steps",
  thinking: "pico/conversation-ui/thinking",
  toolCall: "pico/conversation-ui/tool-call",
  modelSwitch: "pico/conversation-ui/model-switch",
  runEnd: "pico/conversation-ui/run-end",
} as const;

export const footerTypes = {
  copy: "pico/conversation-ui/copy",
  time: "pico/conversation-ui/time",
} as const;

export const archivedNoticeType = "pico/conversation-ui/archived-notice";

export const ArchivedNotice = PanelView(archivedNoticeType);

export const ConversationUi = UiPlugin.api("pico/conversation-ui", {
  features: [
    ArchivedNotice,
    Conversation,
    NewWorkspace,
    RowList,
    RowFooter,
    ToolContent,
    FooterView(footerTypes.copy),
    FooterView(footerTypes.time),
    RowView(rowTypes.user),
    RowView(rowTypes.notice),
    RowView(rowTypes.assistant),
    RowView(rowTypes.steps),
    RowView(rowTypes.thinking),
    RowView(rowTypes.toolCall),
    RowView(rowTypes.modelSwitch),
    RowView(rowTypes.runEnd),
  ],
  hooks: { rows: Rows, footer: Footers, tools: Tools, sides: Sides },
});
