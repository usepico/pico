import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { ActionName } from "@usepico/kernel-api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiHook } from "@usepico/ui/client";
import { Row } from "./row.ts";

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
