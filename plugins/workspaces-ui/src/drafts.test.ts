// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { InputId } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { type Draft, DraftImageId, DraftMessageState, type UiPlugin } from "@usepico/ui/client";
import type { Workspace } from "@usepico/workspaces/api";
import type { Element as DomElement, Window } from "happy-dom";
import {
  click,
  daemonDouble,
  formMaking,
  platform,
  send,
  sessionId,
  settled,
  show,
  titled,
  treeOf,
  workspace,
} from "../test/tree.ts";

const [s1, s2, s3, s4] = [sessionId(1), sessionId(2), sessionId(3), sessionId(4)];
const [demo, site, shop] = [workspace(1, "demo"), workspace(2, "site"), workspace(3, "shop")];

const tab = (session: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
});
const phones = { feature: "pico/relay-ui/phones", props: {} };

const typed = (text: string) => (draft: Draft) => ({ ...draft, text });
const image = { id: DraftImageId.make("a"), name: "a.png" };
const withMessage = (tag: "Sending" | "Failed") => (draft: Draft) => ({
  ...draft,
  text: "",
  messages: [
    {
      id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
      text: "hello",
      images: [],
      state:
        tag === "Sending"
          ? DraftMessageState.Sending()
          : DraftMessageState.Failed({ reason: "pico/server stopped" }),
    },
  ],
});

const decodeProps = Schema.decodeUnknownSync(Schema.Struct({ session: SessionId }));
const sessionIn = (props: unknown) => decodeProps(props).session;

const idle = settled(() => false);
const dom = globalThis as unknown as Window;
const focused = () => dom.document.activeElement?.textContent;

// The tree of a pico with the workspaces demo, with s1 in it, and site.
const tree = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([demo, site]);
  yield* daemon.set.members(demo.id, [s1]);
  yield* daemon.set.titles([titled(s1)]);
  const element = yield* show(daemon.layer);
  yield* settled(() => treeOf(element).length === 2);
  return { ...daemon, element };
});

const shows = (element: DomElement, wanted: ReturnType<typeof treeOf>) =>
  Effect.gen(function* () {
    yield* settled(() => JSON.stringify(treeOf(element)) === JSON.stringify(wanted));
    expect(treeOf(element)).toStrictEqual(wanted);
  });

const own = "Title 1";

describe("a draft in the session tree", () => {
  it.effect(
    "is a row above the sessions of its workspace, newest first, named by the first line of its text or its images, unless it is empty or of a session pico has, and stands apart once its workspace is not open",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        for (const id of [s2, s3, s4]) yield* drafts.begin(id, demo.id);
        yield* drafts.update(s1, typed("of a session"));
        yield* drafts.update(s2, typed("\n  first draft \nsecond line"));
        yield* drafts.update(s3, (draft) => ({ ...draft, images: [image] }));
        yield* drafts.update(s4, typed("   "));
        yield* shows(element, [["demo", "1 image Draft", "first draft Draft", own], ["site"]]);
        yield* drafts.update(s3, (draft) => ({ ...draft, images: [image, image] }));
        yield* drafts.update(s2, (draft) => ({
          ...draft,
          start: { workspace: site.id, model: null },
        }));
        yield* shows(element, [
          ["demo", "2 images Draft", own],
          ["site", "first draft Draft"],
        ]);
        yield* set.workspaces([demo]);
        yield* shows(element, [
          ["demo", "2 images Draft", own],
          ["Archived or missing workspace", "first draft Draft"],
        ]);
        yield* set.workspaces([]);
        yield* settled(() => element.textContent?.includes("New session") === false);
        expect(treeOf(element)).toStrictEqual([
          ["Archived or missing workspace", "2 images Draft", "first draft Draft"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays where it was while the lists do not have the workspace it moved to, and stands apart once they came without it",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        const move = (to: Workspace) =>
          drafts.update(s2, (draft) => ({ ...draft, start: { workspace: to.id, model: null } }));
        yield* drafts.begin(s2, demo.id);
        yield* drafts.update(s2, typed("first draft"));
        const inDemo = [["demo", "first draft Draft", own], ["site"]];
        yield* shows(element, inDemo);
        yield* move(shop);
        yield* idle;
        yield* drafts.update(s2, typed("later"));
        yield* shows(element, [["demo", "later Draft", own], ["site"]]);
        yield* set.titles([titled(s1)]);
        yield* set.members(site.id, [s3]);
        yield* idle;
        expect(treeOf(element)).toStrictEqual([["demo", "later Draft", own], ["site"]]);
        yield* set.workspaces([demo, site, shop]);
        yield* shows(element, [["demo", own], ["site"], ["shop", "later Draft"]]);

        yield* set.workspaces([demo, site]);
        yield* shows(element, [
          ["demo", own],
          ["site"],
          ["Archived or missing workspace", "later Draft"],
        ]);
        yield* move(site);
        yield* shows(element, [
          ["demo", own],
          ["site", "later Draft"],
        ]);
        yield* move(shop);
        yield* idle;
        yield* set.workspaces([demo, { ...site, name: "website" }]);
        yield* shows(element, [
          ["demo", own],
          ["website"],
          ["Archived or missing workspace", "later Draft"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one row all the way of its first message, from the draft to the session, whatever comes first, and cannot be discarded on that way",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        yield* drafts.begin(s2, site.id);
        yield* drafts.update(s2, withMessage("Failed"));
        yield* shows(element, [
          ["demo", own],
          ["site", "hello Draft"],
        ]);
        const rows: Array<string> = [];
        const observer = new dom.MutationObserver(() => {
          rows.push(String(treeOf(element)[1]));
        });
        observer.observe(element as never, { subtree: true, childList: true, characterData: true });
        yield* drafts.update(s2, withMessage("Sending"));
        yield* shows(element, [
          ["demo", own],
          ["site", "hello Sending"],
        ]);
        expect(element.querySelector('[aria-label^="Discard draft"]')).toBeNull();
        yield* set.members(site.id, [s2]);
        yield* idle;
        yield* drafts.update(s2, (draft) => ({ ...draft, start: null }));
        yield* idle;
        yield* drafts.update(s2, (draft) => ({ ...draft, messages: [] }));
        yield* idle;
        expect(treeOf(element)[1]).toStrictEqual(["site", "hello Sending"]);
        yield* set.titles([titled(s1), titled(s2)]);
        yield* shows(element, [
          ["demo", own],
          ["site", "Title 2"],
        ]);
        yield* idle;
        observer.disconnect();
        expect([...new Set(rows)]).toStrictEqual(["site,hello Sending", "site,Title 2"]);
        yield* set.titles([titled(s1)]);
        yield* shows(element, [["demo", own], ["site"]]);
      }).pipe(Effect.scoped),
  );

  // Every order that keeps the order within each of the lists.
  const interleaved = <A>(
    lists: ReadonlyArray<ReadonlyArray<A>>,
  ): ReadonlyArray<ReadonlyArray<A>> =>
    lists.every((list) => list.length === 0)
      ? [[]]
      : lists.flatMap(([first, ...rest], at) =>
          first === undefined
            ? []
            : interleaved(lists.with(at, rest)).map((order) => [first, ...order]),
        );

  // What the row of s2 says from the send of its first message on, whatever pico and this device tell in
  // what order: that the workspace has the session, that the session is there and then its title, and what
  // becomes of the draft, whose field has next in it by then.
  const sentIn = (
    order: ReadonlyArray<string>,
    next: string,
    changes: Readonly<
      Record<string, (window: Effect.Success<typeof tree>) => Effect.Effect<unknown>>
    >,
  ) =>
    Effect.gen(function* () {
      const window = yield* tree;
      const { element, drafts } = window;
      yield* drafts.begin(s2, site.id);
      yield* drafts.update(s2, typed("hello\nto you"));
      yield* shows(element, [
        ["demo", own],
        ["site", "hello Draft"],
      ]);
      const seen = new Set<string>();
      const observer = new dom.MutationObserver(() => {
        seen.add(String(treeOf(element)[1]));
      });
      observer.observe(element as never, { subtree: true, childList: true, characterData: true });
      yield* drafts.update(s2, withMessage("Sending"));
      yield* drafts.update(s2, typed(next));
      const turns = settled(() => false, 40);
      yield* turns;
      for (const each of order) {
        yield* changes[each]?.(window) ?? Effect.die(each);
        yield* turns;
      }
      observer.disconnect();
      return { seen: [...seen], row: treeOf(element)[1] };
    }).pipe(Effect.scoped);

  const change = {
    opened: ({ set }) => set.members(site.id, [s2]),
    created: ({ set }) => set.titles([titled(s1), { session: s2, title: null }]),
    named: ({ set }) => set.titles([titled(s1), { session: s2, title: "hello" }]),
    started: ({ drafts }) => drafts.update(s2, (draft) => ({ ...draft, start: null })),
    sent: ({ drafts }) => drafts.update(s2, (draft) => ({ ...draft, messages: [] })),
    failed: ({ drafts }) =>
      drafts.update(s2, (draft) => ({ ...withMessage("Failed")(draft), text: draft.text })),
  } satisfies Parameters<typeof sentIn>[2];

  it.effect(
    "keeps its name as its message goes to pico, in every order of what pico and the device tell of it, until the session has its title, also when the send fails once the session is there",
    () =>
      Effect.gen(function* () {
        const orders = [
          ...interleaved([["opened"], ["created", "named"], ["started", "sent"]]),
          ...interleaved([["opened"], ["created"], ["started", "failed"]]),
        ];
        expect(orders).toHaveLength(42);
        const sends = orders.flatMap((order) =>
          ["", "the next message"].map((next) => ({ order, next })),
        );
        for (const { order, next } of sends) {
          const { seen, row } = yield* sentIn(order, next, change);
          expect({
            order,
            next,
            seen: new Set([...seen, "site,hello Sending", "site,hello"]),
            row,
          }).toStrictEqual({
            order,
            next,
            seen: new Set(["site,hello Sending", "site,hello"]),
            row: ["site", "hello"],
          });
        }
      }),
    30_000,
  );

  it.effect(
    "names a session without a title, which is New session once nothing is in its draft, and leaves one with a title alone",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        yield* set.members(demo.id, [s1, s2]);
        yield* set.titles([titled(s1), { session: s2, title: null }]);
        yield* shows(element, [["demo", own, "New session"], ["site"]]);
        yield* drafts.update(s1, typed("another"));
        yield* drafts.update(s2, typed("a line\nand more"));
        yield* shows(element, [["demo", own, "a line"], ["site"]]);
        yield* drafts.update(s2, typed(""));
        yield* shows(element, [["demo", own, "New session"], ["site"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one row when pico has its session though this device never heard of it, and leaves none when that session is deleted before the lists had it",
    () =>
      Effect.gen(function* () {
        const { element, drafts, set } = yield* tree;
        yield* drafts.begin(s2, site.id);
        yield* drafts.update(s2, withMessage("Failed"));
        yield* set.members(demo.id, [s1, s2]);
        yield* set.titles([titled(s1), titled(s2)]);
        yield* shows(element, [["demo", own, "Title 2"], ["site"]]);

        yield* drafts.begin(s3, site.id);
        yield* drafts.update(s3, withMessage("Sending"));
        yield* settled(() => treeOf(element)[1]?.length === 2);
        yield* drafts.update(s3, (draft) => ({ ...draft, start: null, messages: [] }));
        yield* idle;
        expect(treeOf(element)[1]).toStrictEqual(["site", "hello Sending"]);
        yield* set.deleted([s3]);
        yield* settled(() => treeOf(element)[1]?.length === 1);
        expect(treeOf(element)[1]).toStrictEqual(["site"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is discarded by its button, whose Undo below the tree brings it back, each with the focus on what the user needs next, until the next click in the tree or until the draft is back",
    () =>
      Effect.gen(function* () {
        const { element, drafts } = yield* tree;
        yield* drafts.begin(s2, demo.id);
        yield* drafts.update(s2, typed("first draft"));
        const row = ["demo", "first draft Draft", own];
        const discard = Effect.gen(function* () {
          yield* shows(element, [row, ["site"]]);
          click(element, '[aria-label="Discard draft first draft"]');
          yield* shows(element, [["demo", own], ["site"]]);
          yield* settled(() => focused() === "Undo");
          expect(focused()).toBe("Undo");
        });
        const status = () => element.querySelector('[role="status"]')?.textContent;
        expect(status()).toBe("");
        yield* discard;
        expect(status()).toBe("Draft discarded");
        (dom.document.activeElement as unknown as { click: () => void }).click();
        yield* shows(element, [row, ["site"]]);
        yield* settled(() => focused() === "first draft Draft");
        expect([focused(), status()]).toStrictEqual(["first draft Draft", ""]);

        const field = dom.document.createElement("textarea");
        dom.document.body.append(field);
        yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()));
        field.focus();
        const start = { workspace: site.id, model: null };
        yield* drafts.update(s2, (draft) => ({ ...draft, start }));
        yield* shows(element, [
          ["demo", own],
          ["site", "first draft Draft"],
        ]);
        yield* drafts.update(s2, typed(""));
        yield* shows(element, [["demo", own], ["site"]]);
        yield* drafts.update(s2, (draft) => ({
          ...typed("first draft")(draft),
          start: { ...start, workspace: demo.id },
        }));
        yield* shows(element, [row, ["site"]]);
        yield* idle;
        expect(dom.document.activeElement).toBe(field);

        yield* discard;
        yield* drafts.restore(s2);
        yield* settled(() => status() === "");
        expect(status()).toBe("");
        yield* discard;
        click(element, "nav li button");
        yield* settled(() => status() === "");
        expect(status()).toBe("");
      }).pipe(Effect.scoped),
  );
});

describe("the button that discards a draft", () => {
  it.effect("leaves one whose message is on its way again, and offers no Undo for it", () =>
    Effect.gen(function* () {
      const { element, drafts } = yield* tree;
      yield* drafts.begin(s2, demo.id);
      yield* drafts.update(s2, withMessage("Failed"));
      yield* shows(element, [["demo", "hello Draft", own], ["site"]]);
      yield* drafts.update(s2, withMessage("Sending"));
      click(element, '[aria-label="Discard draft hello"]');
      yield* shows(element, [["demo", "hello Sending", own], ["site"]]);
      yield* idle;
      expect(treeOf(element)[0]).toStrictEqual(["demo", "hello Sending", own]);
      expect(element.textContent).not.toContain("Undo");
      expect((yield* drafts.of(s2)).messages).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});

describe("New in the session tree", () => {
  const pressNew = ({
    element,
    opened,
  }: {
    readonly element: DomElement;
    readonly opened: Array<{ readonly props: unknown; readonly where: string }>;
  }) =>
    Effect.gen(function* () {
      opened.length = 0;
      click(element, "nav > button");
      yield* settled(() => opened.length > 0);
      expect(opened).toMatchObject([
        { feature: "pico/conversation-ui/conversation", where: "reuse" },
      ]);
      return sessionIn(opened[0]?.props);
    });

  it.effect(
    "opens a new draft in the workspace of the conversation in use, a session's or a draft's, or else the first one, and the same draft while the one in use is empty",
    () =>
      Effect.gen(function* () {
        const window = yield* tree;
        const { drafts, set } = window;
        yield* set.members(site.id, [s2]);
        yield* idle;
        const workspaceOf = (session: typeof s1) =>
          Effect.map(drafts.of(session), ({ start }) => start?.workspace);
        const first = yield* pressNew(window);
        expect(yield* workspaceOf(first)).toBe(demo.id);
        yield* set.tabs([phones, tab(first)]);
        expect(yield* pressNew(window)).toBe(first);
        yield* drafts.update(first, typed("hello"));
        yield* set.tabs([phones, tab(s2), tab(first)]);
        const second = yield* pressNew(window);
        expect(second).not.toBe(first);
        expect(yield* workspaceOf(second)).toBe(site.id);
        yield* drafts.update(second, typed("later"));
        yield* set.tabs([tab(second)], [tab(s1)]);
        expect(yield* workspaceOf(yield* pressNew(window))).toBe(site.id);
        yield* set.workspaces([demo]);
        yield* idle;
        expect(yield* workspaceOf(yield* pressNew(window))).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens beside with the key that a click on a session takes for it, as a draft does",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { element, opened, drafts } = yield* tree;
        yield* drafts.begin(s2, demo.id);
        yield* drafts.update(s2, typed("hello"));
        yield* settled(() => treeOf(element)[0]?.length === 3);
        for (const selector of ["nav > button", "nav li button"]) {
          opened.length = 0;
          send(element, selector, "click", { ctrlKey: true });
          yield* idle;
          expect(opened).toStrictEqual([]);
          send(element, selector, "click", { metaKey: true });
          yield* settled(() => opened.length > 0);
          expect(opened.map(({ where }) => where)).toStrictEqual(["beside"]);
        }
        expect(opened).toMatchObject([{ props: { session: s2 } }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one entry of the + menu for as long as a workspace is open, and goes by the conversation of that Panel and the newest lists",
    () =>
      Effect.gen(function* () {
        const { openers, drafts, set } = yield* daemonDouble;
        const offered: Array<ReadonlyArray<UiPlugin.Opener>> = [];
        yield* Stream.runForEach(openers, (all) => Effect.sync(() => offered.push(all))).pipe(
          Effect.forkScoped,
        );
        yield* idle;
        expect(offered).toStrictEqual([[]]);
        yield* set.workspaces([demo]);
        yield* idle;
        yield* set.workspaces([demo, site]);
        yield* set.members(site.id, [s1]);
        yield* idle;
        expect(offered.map((all) => all.map(({ label }) => label))).toStrictEqual([
          [],
          ["New session"],
        ]);
        const opener = offered[1]?.[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        yield* drafts.begin(s2, demo.id);
        yield* set.tabs([tab(s2), tab(s1)]);
        const opened = yield* opener.open([tab(s1)]);
        const session = sessionIn(opened.props);
        expect(opened).toStrictEqual(tab(session));
        expect(session).not.toBe(s2);
        expect((yield* drafts.of(session)).start?.workspace).toBe(site.id);
        expect(yield* opener.open([phones, tab(s2)])).toStrictEqual(tab(s2));
        yield* set.workspaces([]);
        yield* idle;
        expect(offered.at(-1)).toStrictEqual([]);
        expect(Exit.hasInterrupts(yield* Effect.exit(opener.open([])))).toBe(true);
      }).pipe(Effect.scoped),
  );
});

describe("New workspace in the session tree", () => {
  const withForm = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const element = yield* show(daemon.layer, formMaking(shop));
    const button = () => element.querySelector("nav > button")?.textContent;
    yield* settled(() => button() !== undefined);
    return { ...daemon, element, button };
  });

  it.effect(
    "takes the place of New session while no workspace is open, and the workspace that its form made gets a new session at once",
    () =>
      Effect.gen(function* () {
        const { element, button, opened, drafts, set } = yield* withForm;
        expect(button()).toBe("New workspace");
        expect(element.querySelector("form")).toBeNull();
        click(element, "nav > button");
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button:last-child");
        yield* settled(() => element.querySelector("form") === null);
        yield* idle;
        expect([element.querySelector("form"), opened]).toStrictEqual([null, []]);

        click(element, "nav > button");
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button");
        yield* settled(() => opened.length > 0);
        expect(element.querySelector("form")).toBeNull();
        expect(opened).toMatchObject([
          { feature: "pico/conversation-ui/conversation", where: "reuse" },
        ]);
        expect((yield* drafts.of(sessionIn(opened[0]?.props))).start?.workspace).toBe(shop.id);
        yield* set.workspaces([shop]);
        yield* settled(() => button() === "New session");
        expect(button()).toBe("New session");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the first session of the workspace beside the conversation in use when it was clicked with the key for that",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { element, opened } = yield* withForm;
        send(element, "nav > button", "click", { metaKey: true });
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button");
        yield* settled(() => opened.length > 0);
        expect(opened.map(({ where }) => where)).toStrictEqual(["beside"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps its form when the first workspace comes from elsewhere meanwhile", () =>
    Effect.gen(function* () {
      const { element, button, set } = yield* withForm;
      const first = element.querySelector("nav > button");
      click(element, "nav > button");
      yield* settled(() => element.querySelector("form") !== null);
      const form = element.querySelector("form");
      yield* set.workspaces([demo]);
      yield* settled(() => button() === "New session");
      expect(button()).toBe("New session");
      expect(element.querySelector("form")).toBe(form);
      expect(element.querySelector("nav > button")).toBe(first);
    }).pipe(Effect.scoped),
  );

  it.effect("says that there is no form while no plugin provides one", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const element = yield* show(daemon.layer);
      yield* settled(() => element.querySelector("nav > button") !== null);
      click(element, "nav > button");
      yield* settled(() => element.querySelector('[role="alert"]') !== null);
      expect(element.querySelector('[role="alert"]')?.textContent).toBe(
        "The form for a new workspace is not available",
      );
    }).pipe(Effect.scoped),
  );
});

describe("an empty draft", () => {
  it.effect(
    "goes once no tab shows it any more, or when it is emptied after that, while one that never had a tab, one with something in it and one in another Space stay",
    () =>
      Effect.gen(function* () {
        const { drafts, set } = yield* tree;
        const kept = Effect.map(
          drafts.all.pipe(Stream.take(1), Stream.runHead),
          Option.match({ onNone: () => [], onSome: (all) => all.map(({ session }) => session) }),
        );
        for (const id of [s1, s2, s3, s4]) yield* drafts.begin(id, demo.id);
        yield* drafts.update(s2, typed("hello"));
        yield* drafts.update(s1, typed("  "));
        yield* set.tabs([tab(s3)]);
        yield* idle;
        yield* set.tabs([tab(s1), tab(s2)], [tab(s3)]);
        yield* idle;
        expect(yield* kept).toStrictEqual([s1, s2, s3, s4]);
        yield* set.tabs([tab(s3)]);
        yield* idle;
        expect(yield* kept).toStrictEqual([s2, s3, s4]);
        yield* drafts.update(s2, typed(""));
        yield* idle;
        expect(yield* kept).toStrictEqual([s3, s4]);
      }).pipe(Effect.scoped),
  );

  it.effect("goes at the start of a window whose tabs do not show it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.drafts.begin(s1, demo.id);
      yield* daemon.drafts.begin(s2, demo.id);
      yield* daemon.set.tabs([tab(s2)]);
      yield* show(daemon.layer);
      yield* idle;
      expect((yield* daemon.drafts.of(s1)).start).toBeNull();
      expect((yield* daemon.drafts.of(s2)).start).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});
