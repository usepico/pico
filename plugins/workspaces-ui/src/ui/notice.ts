import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import styles from "./tree.module.css";

export const Undo = Schema.Union([
  Schema.TaggedStruct("Draft", { session: SessionId }),
  Schema.TaggedStruct("Session", { session: SessionId, label: Schema.String }),
  Schema.TaggedStruct("Workspace", { workspace: WorkspaceId, label: Schema.String }),
]);
export type Undo = typeof Undo.Type;

// What the row below the tree says, until the next click in the tree. A failed one that has an undo offers it
// again, and so does one that says an archive may have gone through.
export const Notice = Schema.Struct({
  text: Schema.String,
  undo: Schema.NullOr(Undo),
  failed: Schema.Boolean,
  label: Schema.Literals(["Undo", "Try again"]),
});
export type Notice = typeof Notice.Type;

export const UndoButton = Html.ref("Undo", "button");
export const TreeRoot = Html.ref("Tree", "nav");

export const said = (text: string): Notice => ({
  text,
  undo: null,
  failed: false,
  label: "Undo",
});
export const failure = (text: string, undo: Undo | null = null): Notice => ({
  text,
  undo,
  failed: true,
  label: "Try again",
});
export const undoable = (text: string, undo: Undo): Notice => ({
  text,
  undo,
  failed: false,
  label: "Undo",
});
export const maybeDone = (text: string, undo: Undo): Notice => ({
  text,
  undo,
  failed: true,
  label: "Undo",
});

export const noticeView = <Msg>(
  h: Html.H<Msg>,
  notice: Notice | null,
  onUndo: (undo: Undo) => Msg,
) =>
  h.div
    .key("undo")
    .class(notice !== null && styles.undo)
    .children(
      h.span
        .key(notice?.failed ? "alert" : "status")
        .attr("role", notice?.failed ? "alert" : "status")
        .children(notice?.text ?? false),
      notice?.undo != null &&
        h.button
          .ref(UndoButton)
          .class(styles.undoButton)
          .attr("type", "button")
          .on("click", onUndo(notice.undo))
          .children(notice.label),
    );
