import * as Schema from "effect/Schema";
import { type Mark, matchItems } from "@usepico/palette-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import type { Root } from "./roots.ts";

export const untitled = "New session";

export const Show = Schema.Literals(["all", "archived"]);
export type Show = typeof Show.Type;

// Which workspaces the list is of.
export const Choice = Schema.Union([
  Schema.TaggedStruct("AnyWorkspace", {}),
  Schema.TaggedStruct("NoWorkspace", {}),
  Schema.TaggedStruct("InWorkspace", { id: WorkspaceId }),
]);
export type Choice = typeof Choice.Type;

export const anyWorkspace: Choice = { _tag: "AnyWorkspace" };

// What the message search found in a session: the hit to show and open.
export const Found = Schema.Struct({
  session: SessionId,
  seq: Schema.Int,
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

// The roots the filters leave, in the order they came.
export const shownRoots = (roots: ReadonlyArray<Root>, show: Show, choice: Choice) =>
  roots.filter((root) => (show === "all" || root.archived) && isChosen(choice, root));

// The rows of the roots the filters leave: with no query all of them, else those whose title the words match,
// as the search box matches titles, or that the message search found, in the order of the roots.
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

const valueOf = (choice: Choice) =>
  choice._tag === "InWorkspace"
    ? `in:${choice.id}`
    : choice._tag === "NoWorkspace"
      ? "none"
      : "any";

export const choiceValue = valueOf;

const isId = Schema.is(WorkspaceId);

export const choiceOf = (value: string): Choice => {
  if (value === "none") return { _tag: "NoWorkspace" };
  const id = value.startsWith("in:") ? value.slice(3) : "";
  return isId(id) ? { _tag: "InWorkspace", id } : anyWorkspace;
};
