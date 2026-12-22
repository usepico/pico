import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName, Plugin } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiHook, UiPlugin } from "@usepico/ui/client";

export const ConversationUiApi = Plugin.api("pico/conversation-ui", {});

// A row's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Row = Schema.Struct({
  key: Schema.String,
  type: ActionName,
  seqs: Schema.Array(Seq),
  data: Schema.Json,
});
export type Row = typeof Row.Type;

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
    "The rows a conversation shows, oldest first. The value starts as one row of type pico/conversation-ui/entry for each transcript entry of the session, keyed by its seq, with the entry's kind, key, at and data as its data; pico/conversation-ui's own init handler turns inputs, model results and tool results into its user, assistant, steps and run-end rows. A handler may keep, change or drop any row, and adds rows only of types under its own plugin name, such as acme/notes-ui/notes for acme/notes-ui; a handler that adds a row of another plugin's type, throws or returns rows the schema rejects is skipped. Each row shows by the RowView of its type, or as one line of text when no plugin provides one.",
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
    props: Schema.Struct({ row: Row }),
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

export class RowList extends Feature.Service<RowList>()("pico/conversation-ui/row-list", {
  props: Schema.Struct({ rows: Schema.Array(Row) }),
}) {}

export class Conversation extends Feature.Service<Conversation>()(
  "pico/conversation-ui/conversation",
  { props: Schema.Struct({ session: SessionId }) },
) {}

export const rowTypes = {
  entry: "pico/conversation-ui/entry",
  user: "pico/conversation-ui/user",
  assistant: "pico/conversation-ui/assistant",
  steps: "pico/conversation-ui/steps",
  thinking: "pico/conversation-ui/thinking",
  toolCall: "pico/conversation-ui/tool-call",
  runEnd: "pico/conversation-ui/run-end",
} as const;

export const ConversationUi = UiPlugin.api("pico/conversation-ui", {
  features: [
    Conversation,
    RowList,
    RowView(rowTypes.user),
    RowView(rowTypes.assistant),
    RowView(rowTypes.steps),
    RowView(rowTypes.thinking),
    RowView(rowTypes.toolCall),
    RowView(rowTypes.runEnd),
  ],
  hooks: { rows: Rows },
});
