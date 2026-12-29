import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { type Draft, Drafts, isBlank, isSending } from "@usepico/ui/client";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import {
  type Closed,
  type ClosedSpace,
  type ClosedTab,
  labelOf,
  makeClosed,
  tabsOfEntry,
} from "./closed.ts";
import type { makeNotice } from "./notice.ts";
import { savedDock } from "../sidebar/sidebar.ts";
import { panelsOf, type Gone, type Space } from "../space.ts";

type SessionId = Draft["session"];
type WorkspaceId = NonNullable<Draft["start"]>["workspace"];
type Shown = (space: Space, tab: string) => void;

// What the window closed and can bring back: tabs and Spaces, newest first, in memory until the window
// closes. A Space closed with Space.close names itself in a notice that reopens it. A tab or Space
// that showed a blank draft begins the draft again when it reopens.
export const makeReopen = ({
  spaces,
  current,
  addSpace,
  addTab,
  showTitles,
  showTitle,
  switchTo,
  run,
  notice,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly addSpace: (title: string, saved: ClosedSpace, at: number) => Space;
  readonly addTab: (
    space: Space,
    tab: Tab,
    position: { readonly referenceGroup: string; readonly index?: number },
    moved: { readonly id: string; readonly title: string },
  ) => { readonly id: string };
  readonly showTitles: (space: Space) => void;
  readonly showTitle: (id: string, tab: Tab, title: string) => void;
  readonly switchTo: (space: Space) => void;
  readonly run: (effect: Effect.Effect<unknown>) => unknown;
  readonly notice: Effect.Success<ReturnType<typeof makeNotice>>;
}) =>
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    const closed = makeClosed();
    // The workspace of each draft last seen blank with a start, by session. A draft that leaves
    // drafts.all stays: that is a discard, which reopening undoes.
    const blank = new Map<SessionId, WorkspaceId>();
    let noticed: string | undefined;
    // Set while tabs leave without being closed: a tab moved to another Space, Spaces taken away.
    let leaving = false;

    yield* Effect.forkScoped(
      Stream.runForEach(drafts.all, (all) =>
        Effect.sync(() => {
          for (const draft of all)
            if (draft.start === null || isSending(draft)) blank.delete(draft.session);
            else if (isBlank(draft)) blank.set(draft.session, draft.start.workspace);
        }),
      ),
    );

    // The drafts begin before the tabs that show them are added, in one go, so discardLeft never sees a
    // draft without a tab that it saw one for.
    const withDrafts = (entry: Closed, place: () => void) => {
      const tabs = tabsOfEntry(entry).map((tab) => JSON.stringify(tab.props));
      run(
        Effect.andThen(
          Effect.forEach(
            [...blank].filter(([session]) => tabs.some((props) => props.includes(`"${session}"`))),
            ([session, workspace]) =>
              Effect.gen(function* () {
                const draft = yield* drafts.of(session);
                if (draft.start === null && isBlank(draft)) yield* drafts.begin(session, workspace);
              }),
            { discard: true },
          ),
          Effect.sync(place),
        ),
      );
    };

    const reopenTab = (entry: ClosedTab, shown: Shown | undefined) => {
      const placed = () => {
        const space = spaces().find((each) => each.id === entry.space) ?? current();
        const panels = space === undefined ? undefined : panelsOf(space);
        if (space === undefined || panels === undefined) return;
        const same = panels
          .flatMap(({ tabs }) => tabs)
          .find(({ identity }) => identity === identityOf(entry.tab));
        let id = same?.id;
        if (same !== undefined) space.api.getPanel(same.id)?.api.setActive();
        else {
          const home = panels.find(({ id }) => id === entry.panel);
          const position =
            home === undefined
              ? { referenceGroup: panels[0].id }
              : { referenceGroup: home.id, index: entry.index };
          id = addTab(space, entry.tab, position, entry).id;
          showTitle(id, entry.tab, entry.title);
        }
        switchTo(space);
        if (id !== undefined) shown?.(space, id);
      };
      withDrafts(entry, placed);
    };

    const reopenSpace = (entry: ClosedSpace, shown: Shown | undefined) => {
      const placed = () => {
        const space = addSpace(entry.title, entry, entry.at);
        showTitles(space);
        switchTo(space);
        const active = panelsOf(space)?.[0]?.active;
        if (active !== undefined) shown?.(space, active);
      };
      withDrafts(entry, placed);
    };

    const reopen = (entry: Closed, shown?: Shown) => {
      closed.take(entry.id);
      if (entry.id === noticed) {
        noticed = undefined;
        notice.hide();
      }
      if (entry._tag === "Tab") reopenTab(entry, shown);
      else reopenSpace(entry, shown);
    };

    return {
      follow: closed.follow,
      label: () => labelOf(closed.newest()),
      canReopen: () => closed.newest() !== undefined,
      // shown is told the tab that shows once the entry is back, for a caller that moves the focus to it.
      reopenNewest: (shown?: Shown) => {
        const entry = closed.newest();
        if (entry !== undefined) reopen(entry, shown);
      },
      // Runs f, whose tabs and Spaces that go are no close.
      quietly: <A>(f: () => A): A => {
        leaving = true;
        try {
          return f();
        } finally {
          leaving = false;
        }
      },
      tabGone: (space: string, gone: Gone | undefined) => {
        if (gone !== undefined && !leaving) closed.add({ _tag: "Tab", space, ...gone });
      },
      spaceGone: (space: Space, at: number) => {
        const entry: ClosedSpace = {
          _tag: "Space",
          id: space.id,
          title: space.title,
          dock: savedDock(space),
          recent: space.recent,
          at,
        };
        closed.add(entry);
        noticed = entry.id;
        notice.show(`Closed ${entry.title}`, "Reopen", () => {
          const now = closed.find(entry.id);
          if (now !== undefined) reopen(now);
        });
      },
    };
  });
