// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  daemonDouble,
  pick,
  Plugins,
  rightClick,
  settled,
  show,
  titled,
} from "../test/tree.ts";
import { loadedWith } from "../test/groups.ts";
import { demo, headingOf } from "../test/menus.ts";
import { dom, moreOf, names, ranked, reached, sessions, titlesOf } from "../test/folding.ts";

describe("a workspace that is archived from its menu and brought back by Undo", () => {
  it.effect("draws what the five-row rule gives it, though the pointer is on the list again", () =>
    Effect.gen(function* () {
      dom.localStorage.clear();
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, sessions(8));
      yield* daemon.set.titles(sessions(8).map(titled));
      yield* daemon.set.states(ranked(8));
      daemon.answer("pico/workspaces/patch", (input) =>
        daemon.set
          .workspaces(input["archived"] === true ? [] : [demo])
          .pipe(Effect.as({ _tag: "Patched" })),
      );
      const element = yield* show(daemon.layer);
      yield* reached(() => titlesOf(element).length === 5);

      const listNode = element.querySelector("nav > div > section")?.parentElement;
      const pointer = (type: "pointerenter" | "pointerleave") =>
        listNode?.dispatchEvent(new dom.Event(type));
      pointer("pointerenter");
      rightClick(element, headingOf(demo.id));
      yield* reached(() => element.querySelectorAll('[role="menuitem"]').length > 0);
      pointer("pointerleave");
      pick(element, "Archive");
      yield* reached(() => element.querySelectorAll("section").length === 0);
      pointer("pointerenter");
      click(element, "nav > div > button");
      yield* reached(() => element.querySelectorAll("section").length === 1);
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
      expect(moreOf(element)).toBe("Show 3 more");
      pointer("pointerleave");
      yield* settled(() => false, 20);
      expect(titlesOf(element)).toStrictEqual(names(0, 1, 2, 3, 4));
    }).pipe(Effect.provideService(Plugins, loadedWith()), Effect.scoped),
  );
});
