import * as Schema from "effect/Schema";
import { type Mark, matchItems } from "@usepico/palette-ui/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import type { Root } from "./roots.ts";

export const untitled = "New session";

export const Show = Schema.Literals(["all", "archived"]);
export type Show = typeof Show.Type;

export const Choice = Schema.Union([
  Schema.TaggedStruct("AnyWorkspace", {}),
  Schema.TaggedStruct("NoWorkspace", {}),
  Schema.TaggedStruct("InWorkspace", { id: WorkspaceId }),
]);
export type Choice = typeof Choice.Type;

export const anyWorkspace: Choice = { _tag: "AnyWorkspace" };

export const Found = Schema.Struct({
  session: SessionId,
  seq: Seq,
  snippet: Schema.String,
  marks: Schema.Array(Schema.Tuple([Schema.Int, Schema.Int])),
});
export type Found = typeof Found.Type;

export interface Row {
  readonly root: Root;
  readonly marks: ReadonlyArray<Mark>;
  readonly found: Found | null;
}

const isChosen = (choice: Choice, { workspace }: Root) => {
  switch (choice._tag) {
    case "AnyWorkspace":
      return true;
    case "NoWorkspace":
      return workspace === null;
    case "InWorkspace":
      return workspace?.id === choice.id;
  }
};

export const shownRoots = (roots: ReadonlyArray<Root>, show: Show, choice: Choice) =>
  roots.filter((root) => (show === "all" || root.archived) && isChosen(choice, root));

export const rowsOf = (
  roots: ReadonlyArray<Root>,
  query: string,
  found: ReadonlyMap<string, Found>,
): ReadonlyArray<Row> => {
  if (query.trim() === "") return roots.map((root) => ({ root, marks: [], found: null }));
  const titled = new Map(
    matchItems(
      query,
      roots.map((root) => ({ root, label: root.title ?? untitled })),
    ).map(({ root, marks }) => [root.id, marks] as const),
  );
  return roots.flatMap((root) => {
    const hit = found.get(root.id) ?? null;
    const marks = titled.get(root.id);
    return marks === undefined && hit === null ? [] : [{ root, marks: marks ?? [], found: hit }];
  });
};

export const choiceValue = (choice: Choice) =>
  choice._tag === "InWorkspace"
    ? `in:${choice.id}`
    : choice._tag === "NoWorkspace"
      ? "none"
      : "any";

const isId = Schema.is(WorkspaceId);

export const choiceOf = (value: string): Choice => {
  if (value === "none") return { _tag: "NoWorkspace" };
  const id = value.startsWith("in:") ? value.slice(3) : "";
  return isId(id) ? { _tag: "InWorkspace", id } : anyWorkspace;
};
