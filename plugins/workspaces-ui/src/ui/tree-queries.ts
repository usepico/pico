import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { SessionId } from "@usepico/transcript/api";
import { Current, Discarded } from "./commands.ts";
import { DraftRows, Groups, Lists } from "./draft-rows.ts";
import { FoldsQuery } from "./folds/folds.ts";
import { draftsRead, groupsChanged, type Queried } from "./folds/seen.ts";
import { PagesQuery } from "./pages/pages.ts";
import { Now } from "./times/clock.ts";
import { TreeMessage } from "./tree-model.ts";

export const treeQueries = {
  lists: { query: Lists, args: () => ({}) },
  current: {
    query: Current,
    args: () => ({}),
    onChange: () => TreeMessage.CurrentChanged(),
  },
  folds: { query: FoldsQuery, args: () => ({}) },
  draftRows: {
    query: DraftRows,
    args: () => ({}),
    onChange: draftsRead,
  },
  now: { query: Now, args: () => ({}) },
  pages: { query: PagesQuery, args: () => ({}) },
  groups: {
    query: Groups,
    args: () => ({}),
    onChange: groupsChanged,
  },
  discarded: {
    query: Discarded,
    args: () => ({}),
    onChange: (result: Queried<ReadonlyArray<SessionId>>) =>
      Option.match(AsyncResult.value(result), {
        onNone: () => undefined,
        onSome: (sessions) => TreeMessage.DiscardedChanged({ sessions }),
      }),
  },
};
