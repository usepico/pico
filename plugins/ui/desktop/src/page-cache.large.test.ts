import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { showTree } from "../test/drafts.ts";
import { BuiltApp } from "../test/electron.ts";
import { launch, openFromMenu, promise } from "../test/layout-window.ts";
import {
  chooseModel,
  chooseWorkspace,
  newPage,
  pressNew,
  send,
  showSidebarTree,
  started,
  twoWorkspaces,
  typeMessage,
} from "../test/new-session.ts";
import { FirstParty, pageBuilds, picoHomeWith, replyTo, startDaemon } from "../test/pico.ts";
import { panel, written } from "../test/user-plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the page of a start in a home whose content an earlier start of this file built", (it) => {
  it.effect(
    "is the stored one, opens in its window and gets the reply to a message, unless the start asks to build it",
    () =>
      Effect.gen(function* () {
        const { daemon } = yield* twoWorkspaces;
        yield* daemon.stop;
        const { home } = yield* twoWorkspaces;
        expect(yield* pageBuilds(home)).toStrictEqual(["reused"]);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* typeMessage(window, "hello");
        yield* chooseModel(window, "sonnet-5");
        yield* chooseWorkspace(window, "site");
        yield* send(window);
        yield* promise(() => started(window).getByText(replyTo("hello")).waitFor());
        expect(yield* promise(() => newPage(window).field.count())).toBe(0);
        const asked = yield* picoHomeWith();
        const inherited = { ...asked.env, PICO_TEST_PAGE_CACHE: `${asked.release}/../page-cache` };
        yield* startDaemon({ ...asked, env: inherited }, { builds: "page" });
        expect(yield* pageBuilds(asked)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is built again when a file of a user's plugin changed, and its window shows the change",
    () =>
      Effect.gen(function* () {
        const before = yield* picoHomeWith();
        yield* written(before.home, "clock", panel("clock", { text: "first text" }));
        yield* startDaemon(before);
        const home = yield* picoHomeWith();
        yield* written(home.home, "clock", panel("clock", { text: "second text" }));
        yield* startDaemon(home);
        expect(yield* pageBuilds(home)).toStrictEqual(["built"]);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showTree(window);
        yield* openFromMenu(window, 0, "me/clock/panel");
        yield* promise(() =>
          window.page.getByText("second text", { exact: true }).waitFor({ timeout: 15_000 }),
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
