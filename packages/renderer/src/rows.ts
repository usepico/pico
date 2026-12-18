import * as Schema from "effect/Schema";
import { Row } from "@usepico/ui-api";
import { type DaemonTree, decodeDaemonTree } from "./tree.ts";

// ViewOp with each row's node left undecoded, so one bad node costs its subtree, not the view.
const LooseRow = Schema.Struct({
  key: Row.fields.key,
  order: Row.fields.order,
  node: Schema.Unknown,
});
const LooseOp = Schema.Union([
  Schema.TaggedStruct("Snapshot", { rows: Schema.Array(LooseRow) }),
  Schema.TaggedStruct("Put", { row: LooseRow }),
  Schema.TaggedStruct("Drop", { key: Row.fields.key }),
]);
const decodeOp = Schema.decodeUnknownOption(LooseOp);

// node is the row's node as the view sent it, which the client store keeps.
export interface ShownRow {
  readonly key: string;
  readonly order: string;
  readonly node: unknown;
  readonly tree: DaemonTree;
}

type Settled =
  | { readonly _tag: "Waiting" }
  | { readonly _tag: "Shown"; readonly rows: ReadonlyMap<string, ShownRow> }
  | { readonly _tag: "Failed"; readonly problem: string };

// Until its stream sends the first item, a subscription shows rows from before that stream: those
// its last stream left when it restarted, or those this device kept from when it last showed the
// view. A stream that ends first leaves them shown, like any stream that ends; one that ends before
// any rows show leaves its problem shown until the kept rows are read.
export type View = Settled | { readonly _tag: "Stale"; readonly showing: Settled };

export const waiting: Settled = { _tag: "Waiting" };

export const shownRow = (row: typeof LooseRow.Type): ShownRow => ({
  key: row.key,
  order: row.order,
  node: row.node,
  tree: decodeDaemonTree(row.node),
});

export type Event =
  | { readonly _tag: "Start" }
  | { readonly _tag: "Restart" }
  | { readonly _tag: "Kept"; readonly rows: ReadonlyMap<string, ShownRow> }
  | { readonly _tag: "Item"; readonly value: unknown }
  | { readonly _tag: "End"; readonly problem: string };

const unreadableOp = "the view sent an update this app cannot read";

export const showing = (view: View): Settled => (view._tag === "Stale" ? view.showing : view);

export const reduce = (current: View, event: Event): View => {
  if (event._tag === "Start") return waiting;
  if (event._tag === "Restart") return { _tag: "Stale", showing: showing(current) };
  if (event._tag === "Kept")
    return current._tag === "Waiting" ||
      (current._tag === "Stale" && current.showing._tag !== "Shown")
      ? { _tag: "Stale", showing: { _tag: "Shown", rows: event.rows } }
      : current;
  if (event._tag === "End") {
    const settled = showing(current);
    if (settled._tag === "Shown") return settled;
    const failed: Settled = { _tag: "Failed", problem: event.problem };
    return current._tag === "Failed" ? failed : { _tag: "Stale", showing: failed };
  }
  const view = current._tag === "Stale" ? waiting : current;
  if (view._tag === "Failed") return view;
  const op = decodeOp(event.value);
  if (op._tag === "None") return { _tag: "Failed", problem: unreadableOp };
  const rows = view._tag === "Shown" ? view.rows : new Map<string, ShownRow>();
  switch (op.value._tag) {
    case "Snapshot":
      return { _tag: "Shown", rows: new Map(op.value.rows.map((row) => [row.key, shownRow(row)])) };
    case "Put":
      return { _tag: "Shown", rows: new Map(rows).set(op.value.row.key, shownRow(op.value.row)) };
    case "Drop": {
      const next = new Map(rows);
      next.delete(op.value.key);
      return { _tag: "Shown", rows: next };
    }
  }
};

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const ordered = (rows: ReadonlyMap<string, ShownRow>): ReadonlyArray<ShownRow> =>
  [...rows.values()].sort((a, b) => compare(a.order, b.order) || compare(a.key, b.key));
