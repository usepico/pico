// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { UiPlugin } from "@usepico/ui/client";
import { type Page, WorkspacesUi } from "./api.ts";
import {
  click,
  daemonDouble,
  Plugins,
  platform,
  send,
  sessionId,
  settled,
  show,
  Titled,
  titled,
  workspace,
} from "../test/tree.ts";
import { loadedWith, plugin } from "../test/groups.ts";
import { rowOf, status } from "../test/menus.ts";
import { rightClick, menuLabels, pick } from "../test/tree.ts";

const notes = "acme/notes-ui/notes";
const history = "acme/history-ui/history";

const extend = (...added: ReadonlyArray<Page>) =>
  WorkspacesUi.hooks.pages.on("extend", (all) => [...all, ...added]);

const ran = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const loaded = {
      changes: Stream.succeed<UiPlugin.Contributions>({
        handlers: plugins.flatMap(({ name, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }),
    };
    const run = yield* WorkspacesUi.hooks.pages.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, loaded),
    );
    const [out = []] = yield* run(Stream.succeed<ReadonlyArray<Page>>([])).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { features: out.map(({ feature }) => feature), pages: out, warnings };
  });

describe("the pages hook", () => {
  it.effect(
    "starts empty and lets a handler add pages of its own plugin, in the order it lists them",
    () =>
      Effect.gen(function* () {
        expect(yield* ran()).toStrictEqual({ features: [], pages: [], warnings: [] });
        const { features, warnings } = yield* ran(
          plugin(
            "acme/notes-ui",
            extend(
              { feature: notes, icon: "clock" },
              { feature: "acme/notes-ui/other", icon: "x" },
            ),
          ),
          plugin("acme/history-ui", extend({ feature: history, icon: "clock" })),
        );
        expect(features).toStrictEqual([history, notes, "acme/notes-ui/other"]);
        expect(warnings).toStrictEqual([]);
      }),
  );

  const bad = (
    why: string,
    handler: (all: ReadonlyArray<Page>) => ReadonlyArray<Page>,
    expected: string,
  ) =>
    it.effect(
      `skips a handler that ${why}, names its plugin in the warning, and keeps the others`,
      () =>
        Effect.gen(function* () {
          const { features, warnings } = yield* ran(
            plugin("acme/bad-ui", WorkspacesUi.hooks.pages.on("extend", handler)),
            plugin("acme/history-ui", extend({ feature: history, icon: "clock" })),
          );
          expect(features).toStrictEqual([history]);
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toContain("acme/bad-ui");
          expect(warnings[0]).toContain(expected);
        }),
    );

  bad(
    "throws",
    () => {
      throw new Error("no pages");
    },
    "no pages",
  );
  bad("returns data the schema rejects", () => [{ feature: "acme/bad-ui/x" } as never], "schema");
  bad(
    "adds the Feature of another plugin",
    (all) => [...all, { feature: history, icon: "clock" }],
    `the page ${history}, which is outside acme/bad-ui/`,
  );
  bad(
    "lists a Feature twice",
    (all) => [
      ...all,
      { feature: "acme/bad-ui/x", icon: "clock" },
      { feature: "acme/bad-ui/x", icon: "x" },
    ],
    "the page acme/bad-ui/x twice",
  );

  it.effect(
    "skips a handler that changes the icon of a page it got, and keeps the page as it was",
    () =>
      Effect.gen(function* () {
        const { pages, warnings } = yield* ran(
          plugin("acme/history-ui", extend({ feature: history, icon: "clock" })),
          plugin(
            "acme/zed-ui",
            WorkspacesUi.hooks.pages.on("extend", (all) =>
              all.map((page) => ({ ...page, icon: "x" })),
            ),
          ),
        );
        expect(pages).toStrictEqual([{ feature: history, icon: "clock" }]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("acme/zed-ui");
        expect(warnings[0]).toContain(`the icon of the page ${history}`);
      }),
  );
});

const tab = (feature: string, title: string, props: unknown = {}) => ({
  feature,
  props,
  title,
});

const s0 = sessionId(0);
const demo = workspace(1, "demo");

const withPages = (
  plugins: ReadonlyArray<ReturnType<typeof plugin>>,
  tabs: ReadonlyArray<ReturnType<typeof tab>>,
) =>
  Effect.provideService(
    Effect.provideService(
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s0]);
        yield* daemon.set.titles([titled(s0)]);
        const element = yield* show(daemon.layer);
        yield* settled(() => element.querySelector("nav li > div > button") !== null);
        return { daemon, element };
      }),
      Titled,
      tabs,
    ),
    Plugins,
    loadedWith(...plugins),
  );

const historyOnly = [plugin("acme/history-ui", extend({ feature: history, icon: "clock" }))];
const historyTab = [tab(history, "History", { view: "all" })];
const withEntry = Effect.provideService(
  Effect.provideService(daemonDouble, Titled, [tab(history, "History")]),
  Plugins,
  loadedWith(plugin("acme/history-ui", extend({ feature: history, icon: "clock" }))),
);
const iconsIn = (element: Parameters<typeof status>[0]) =>
  [...element.querySelectorAll("nav > ul > li > button use")].map((use) =>
    use.getAttribute("href"),
  );
const pagesIn = (element: Parameters<typeof status>[0]) =>
  [...element.querySelectorAll("nav > ul > li > button")].map((button) => button.textContent);

describe("the session tree with pages", () => {
  it.effect(
    "shows no entry where no plugin adds a page, and none for a Feature that is not among the tabs",
    () =>
      Effect.gen(function* () {
        const plain = yield* withPages([], historyTab);
        expect(plain.element.querySelector("nav > ul")).toBeNull();
        const missing = yield* withPages(historyOnly, []);
        expect(missing.element.querySelector("nav > ul")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each page with its tab's title, in the order of the hook's value, after the notice",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withPages(
          [
            plugin("acme/history-ui", extend({ feature: history, icon: "clock" })),
            plugin("acme/notes-ui", extend({ feature: notes, icon: "x" })),
          ],
          [tab(notes, "Notes"), tab(history, "History")],
        );
        yield* settled(() => pagesIn(element).length === 2);
        expect(pagesIn(element)).toStrictEqual(["History", "Notes"]);
        expect(
          [...element.querySelectorAll('[data-testid="workspaces-ui/page-entry"]')].map(
            (entry) => entry.textContent,
          ),
        ).toStrictEqual(["History", "Notes"]);
        const nav = element.querySelector("nav");
        expect(nav?.lastElementChild?.tagName).toBe("UL");
        expect(iconsIn(element)).toStrictEqual(["#pico-icon-clock", "#pico-icon-x"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the page's tab with its props where it shows, beside at Mod+click and Mod+Enter, and nothing at Control+click on a Mac",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { daemon, element } = yield* withPages(historyOnly, historyTab);
        yield* settled(() => pagesIn(element).length === 1);
        const page = "nav > ul > li > button";
        click(element, page);
        yield* settled(() => daemon.opened.length === 1);
        expect(daemon.opened).toStrictEqual([
          { feature: history, props: { view: "all" }, where: "reveal" },
        ]);
        send(element, page, "click", { metaKey: true });
        yield* settled(() => daemon.opened.length === 2);
        expect(daemon.opened[1]).toStrictEqual({
          feature: history,
          props: { view: "all" },
          where: "beside",
        });
        send(element, page, "click", { ctrlKey: true });
        yield* settled(() => false, 20);
        expect(daemon.opened).toHaveLength(2);
        expect(send(element, page, "keydown", { key: "Enter", metaKey: true })).toBe("taken");
        yield* settled(() => daemon.opened.length === 3);
        expect(daemon.opened[2]).toStrictEqual(daemon.opened[1]);
      }).pipe(Effect.scoped),
  );

  it.effect("takes the notice away at a click on a page, as any click in the tree does", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withPages(historyOnly, historyTab);
      const idle = { session: s0, running: false, needsUser: false };
      yield* daemon.set.states([idle]);
      daemon.answer("pico/loop/archive", () =>
        Effect.as(daemon.set.states([{ ...idle, archived: true }]), {
          _tag: "Archived",
          session: s0,
          seq: 1,
        }),
      );
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Archive");
      yield* settled(() => status(element) === "Archived Title 0");
      click(element, "nav > ul > li > button");
      yield* settled(() => status(element) === "");
      expect(status(element)).toBe("");
      expect(daemon.opened.map(({ feature }) => feature)).toStrictEqual([history]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the entry's element over a change of the plugins that leaves its page as it was",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withPages(historyOnly, historyTab);
        yield* settled(() => pagesIn(element).length === 1);
        const before = element.querySelector("nav > ul > li > button");
        yield* daemon.set.reloaded();
        yield* daemon.set.reloaded();
        yield* settled(() => false, 20);
        expect(element.querySelector("nav > ul > li > button")).toBe(before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the entry, and opens its page, while the list says Loading… and when it could not be loaded",
    () =>
      Effect.gen(function* () {
        const daemon = yield* withEntry;
        yield* daemon.set.holdWorkspaces(true);
        const element = yield* show(daemon.layer);
        yield* settled(() => pagesIn(element).length === 1);
        expect(element.querySelector("nav > p")?.textContent).toBe("Loading…");
        click(element, "nav > ul > li > button");
        yield* settled(() => daemon.opened.length === 1);

        const entry = element.querySelector("nav > ul > li > button");
        yield* daemon.set.holdWorkspaces(false);
        yield* daemon.set.workspaces([demo]);
        yield* daemon.set.members(demo.id, [s0]);
        yield* daemon.set.titles([titled(s0)]);
        yield* settled(() => element.querySelector("nav li > div > button") !== null);
        expect(element.querySelector("nav > ul > li > button")).toBe(entry);

        yield* daemon.set.workspacesFailure({
          _tag: "Failed",
          message: "interrupted",
          mayHaveRun: true,
        });
        yield* settled(() => element.querySelector('nav > [role="alert"]') !== null);
        expect(pagesIn(element)).toStrictEqual(["History"]);
        click(element, "nav > ul > li > button");
        yield* settled(() => daemon.opened.length === 2);
      }).pipe(Effect.scoped),
  );
});
