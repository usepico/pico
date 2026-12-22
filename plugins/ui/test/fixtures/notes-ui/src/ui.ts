import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, type Row, RowView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const Notes = RowView("acme/notes-ui/notes");

const NotesUi = UiPlugin.api("acme/notes-ui", { features: [Notes] });

const Note = Schema.Struct({
  kind: Schema.Literal("acme-note"),
  data: Schema.Struct({ text: Schema.String }),
});
const noteOf = (row: Row) =>
  row.type === "pico/conversation-ui/entry"
    ? Option.getOrUndefined(Schema.decodeUnknownOption(Note)(row.data))
    : undefined;

// Each run of acme-note entries in a row, as one row of its own type with the notes' texts.
const merged = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> =>
  rows.reduce<Array<Row>>((out, row) => {
    const note = noteOf(row);
    if (note === undefined) return [...out, row];
    const last = out.at(-1);
    if (last?.type === "acme/notes-ui/notes" && Array.isArray(last.data))
      return [
        ...out.slice(0, -1),
        { ...last, seqs: [...last.seqs, ...row.seqs], data: [...last.data, note.data.text] },
      ];
    return [
      ...out,
      {
        key: row.key,
        type: ActionName.make("acme/notes-ui/notes"),
        seqs: row.seqs,
        data: [note.data.text],
      },
    ];
  }, []);

const NotesRow = Html.component({
  name: "NotesRow",
  props: Notes.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const texts = Array.isArray(h.props.row.data) ? h.props.row.data.map(String) : [];
    return h.p.attr("aria-label", "Notes").children(`${texts.length} notes: ${texts.join(", ")}`);
  },
});

export default UiPlugin.define(NotesUi, {
  features: Notes.toLayer(NotesRow),
  hooks: [ConversationUi.hooks.rows.on("filter", merged)],
});
