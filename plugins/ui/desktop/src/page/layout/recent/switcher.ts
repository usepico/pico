import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import { element } from "@usepico/ui-page/element";
import { liveIds, ranked, type SpaceTabs, seeded, touched, usedTab } from "./order.ts";
import { panelsOf, type Space } from "../space.ts";
import { begin, chosen, step, type Walk, without } from "./walk.ts";

const listShowsAfter = "120 millis";

const modifiersHeld = (event: KeyboardEvent) => event.ctrlKey || event.altKey || event.metaKey;

const modalOpen = () => document.querySelector('dialog[open], [aria-modal="true"]') !== null;

// The tabs of every Space by most recent use, and the switcher between them. A step goes at once to
// the tab used before, or, while Control, Alt or Command is held, shows a list that further steps
// move through and that the release of the modifiers opens the choice of. The list never takes the
// focus, and walking it leaves the order as it is.
export const makeRecent = ({
  container,
  spaces,
  current,
  spaceOfTab,
  switchTo,
  focus,
}: {
  readonly container: HTMLElement;
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly spaceOfTab: (id: string) => Space | undefined;
  readonly switchTo: (space: Space) => void;
  readonly focus: (id: string) => void;
}) =>
  Effect.gen(function* () {
    const overlay = element("div", "pico-recent");
    overlay.hidden = true;
    const card = element("div", "pico-recent-card");
    const heading = element("p", "pico-recent-title", "Recent tabs");
    const rows = element("ul", "pico-recent-rows");
    rows.setAttribute("role", "listbox");
    rows.setAttribute("aria-label", "Recent tabs");
    card.append(heading, rows);
    overlay.append(card);
    const status = element("div", "pico-visually-hidden");
    status.setAttribute("role", "status");
    container.append(overlay, status);

    const showLater = yield* FiberHandle.runtime(yield* FiberHandle.make())<never>();

    let order: ReadonlyArray<string> = [];
    let walk: Walk | undefined;
    let visible = false;
    let held = false;

    const snapshot = (): ReadonlyArray<SpaceTabs> =>
      spaces().map((space) => ({
        id: space.id,
        panels: (panelsOf(space) ?? []).map(({ active, tabs }) => ({
          shown: active,
          tabs: tabs.map(({ id }) => id),
        })),
      }));

    const describe = (id: string) => ({
      title: spaceOfTab(id)?.api.getPanel(id)?.title || "Untitled",
      space: spaceOfTab(id)?.title ?? "",
    });

    const render = () => {
      if (walk === undefined) return;
      const at = chosen(walk);
      status.textContent = at === undefined ? "" : `${describe(at).title}, ${describe(at).space}`;
      if (!visible) return;
      rows.replaceChildren(
        ...walk.ids.map((id) => {
          const { title, space } = describe(id);
          const row = element("li", "pico-recent-row");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(id === at));
          row.append(
            element("span", "pico-recent-name", title),
            element("span", "pico-recent-space", space),
          );
          return row;
        }),
      );
      rows.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (modifiersHeld(event)) return;
      if (modalOpen()) cancel();
      else commit();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    const onBlur = () => {
      held = false;
      cancel();
    };
    const track = (event: KeyboardEvent) => {
      held = modifiersHeld(event);
    };

    // The tracker sees every key of the window, so that a command that starts after the release of the
    // modifiers, as commands run asynchronously, still knows that nothing is held.
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
    window.addEventListener("blur", onBlur);

    const end = () => {
      if (walk === undefined) return;
      walk = undefined;
      visible = false;
      showLater(Effect.void);
      overlay.hidden = true;
      status.textContent = "";
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
    const cancel = () => {
      end();
      observe();
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        end();
        window.removeEventListener("keydown", track, true);
        window.removeEventListener("keyup", track, true);
        window.removeEventListener("blur", onBlur);
        overlay.remove();
        status.remove();
      }),
    );

    const observe = () => {
      if (walk !== undefined) {
        const next = without(walk, (id) => spaceOfTab(id) !== undefined);
        if (next === undefined) end();
        else {
          walk = next;
          render();
        }
        return;
      }
      const now = snapshot();
      const live = new Set(liveIds(now));
      order = order.filter((id) => live.has(id));
      const used = usedTab(now, current()?.id ?? "");
      if (used !== undefined && order[0] !== used) order = touched(order, used);
    };

    const open = (id: string) => {
      const space = spaceOfTab(id);
      const panel = space?.api.getPanel(id);
      if (space === undefined || panel === undefined) return;
      panel.api.setActive();
      if (space !== current()) switchTo(space);
      focus(id);
      observe();
    };

    const commit = () => {
      const done = walk;
      end();
      const id = done === undefined ? undefined : chosen(done);
      if (done !== undefined && id !== undefined && id !== done.used) open(id);
    };

    return {
      seed: () => {
        order = seeded(snapshot(), current()?.id ?? "");
      },
      observe,
      step: (by: 1 | -1) => {
        if (walk !== undefined) {
          walk = step(walk, by);
          render();
          return;
        }
        observe();
        const now = snapshot();
        const first = begin(
          ranked(order, now, current()?.id ?? ""),
          usedTab(now, current()?.id ?? ""),
          by,
        );
        if (first === undefined) return;
        const id = chosen(first);
        if (!held) {
          if (id !== undefined) open(id);
          return;
        }
        walk = first;
        window.addEventListener("keyup", onKeyUp, true);
        window.addEventListener("keydown", onKeyDown, true);
        render();
        showLater(
          Effect.sleep(listShowsAfter).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (walk === undefined) return;
                visible = true;
                overlay.hidden = false;
                render();
              }),
            ),
          ),
        );
      },
    };
  });
