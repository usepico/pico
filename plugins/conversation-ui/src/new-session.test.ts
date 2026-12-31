// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { fieldText, messageField, settled, typeInto } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { InputId } from "@usepico/loop/api";
import { Daemon, type Draft, DraftMessageState, Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { SessionId } from "@usepico/transcript/api";
import { Workspace } from "@usepico/workspaces/api";
import type { Window } from "happy-dom";
import { clickText, daemonDouble, idle, press, rowsOf, said, show } from "../test/conversation.ts";

const workspace = (n: number, name: string) =>
  Schema.decodeSync(Workspace)({
    id: `01KDVDNA006WS0A7AS7VS1W0W${n}`,
    name,
    projects: [`/tmp/${name}`],
    archived: false,
  });
const [demo, site] = [workspace(1, "demo"), workspace(2, "site")];
const fable = { provider: "acme", model: "fable" };

const dom = globalThis as unknown as Window;

const sending = (draft: Draft): Draft => ({
  ...draft,
  text: "",
  messages: [
    {
      id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
      text: draft.text,
      images: [],
      state: DraftMessageState.Sending(),
    },
  ],
});

// The conversation of s1, which has only a draft in demo, and pico's list of open workspaces.
const newSession = Effect.gen(function* () {
  const double = yield* daemonDouble;
  const workspaces = yield* SubscriptionRef.make([demo, site]);
  const daemon = Daemon.of({
    ...double.daemon,
    subscribe: ((action: { readonly name: string }) =>
      action.name === "pico/workspaces/watch"
        ? SubscriptionRef.changes(workspaces)
        : Stream.never) as never,
  });
  const context = yield* Layer.build(memoryDrafts());
  const drafts = Context.get(context, Drafts);
  yield* drafts.chose(fable);
  yield* drafts.begin(s1, demo.id);
  const shown = yield* show({ ...double, daemon }, s1, [], [], Layer.succeedContext(context));
  yield* settled(() => messageField(shown.element) !== null);
  const text = () => shown.element.querySelector('[aria-label="Conversation"]')?.textContent;
  // The workspace the page names below its message field.
  const chosen = () =>
    shown.element.querySelector('[aria-haspopup="menu"]')?.getAttribute("aria-label") ?? null;
  yield* settled(() => text() === "What should we do in demo?");
  return { ...double, ...shown, drafts, workspaces, text, chosen };
});

describe("the page of a session pico does not have", () => {
  it.effect(
    "asks what to do in the draft's workspace, says that the session starts once the message is on its way, and then is the conversation, all with one message field that keeps its focus and its text",
    () =>
      Effect.gen(function* () {
        const { element, drafts, text, chosen, commit } = yield* newSession;
        const field = messageField(element);
        if (field === null) return yield* Effect.die("no message field");
        const label = () => element.querySelector("section")?.getAttribute("aria-label");
        const page = () => element.querySelector("section")?.getAttribute("data-page");
        expect([text(), label(), page()]).toStrictEqual([
          "What should we do in demo?",
          "New session",
          "new",
        ]);
        (field as unknown as HTMLElement).focus();
        typeInto(field, "hello");
        yield* drafts.update(s1, sending);
        yield* settled(() => text() === "Starting the session…");
        expect([text(), chosen(), page()]).toStrictEqual([
          "Starting the session…",
          null,
          "starting",
        ]);
        typeInto(field, "and then");
        yield* drafts.update(s1, (draft) => ({ ...draft, start: null }));
        yield* commit([said("hello", 1_000)]);
        yield* settled(() => rowsOf(element).length === 1);
        expect(rowsOf(element)).toStrictEqual(["pico/conversation-ui/user: User hello"]);
        expect([label(), page()]).toStrictEqual([`Session ${s1}`, "session"]);
        expect(messageField(element)).toBe(field);
        expect(dom.document.activeElement).toBe(field);
        expect(fieldText(field)).toBe("and then");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays the page of the draft in a tab that still has the id the draft moved from, and never says that its session was deleted",
    () =>
      Effect.gen(function* () {
        const { element, drafts, text } = yield* newSession;
        yield* drafts.move(s1, SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9"));
        yield* idle;
        expect([
          text(),
          element.querySelector("section")?.getAttribute("aria-label"),
        ]).toStrictEqual(["What should we do in demo?", "New session"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets the user choose the workspace by its name, beside the folder of the chosen one, and asks for another one while the draft's is not open",
    () =>
      Effect.gen(function* () {
        const { element, drafts, workspaces, text, chosen } = yield* newSession;
        const items = () =>
          [...element.querySelectorAll('[role^="menuitem"]')].map(
            (item) => `${item.textContent} ${item.getAttribute("aria-checked") ?? "entry"}`,
          );
        const choose = (id: string) =>
          Effect.gen(function* () {
            press(element, '[aria-haspopup="menu"]');
            yield* settled(() => element.querySelector('[role="menu"][data-open]') !== null);
            press(element, `[role="menuitemradio"][data-menu-item="${id}"]`);
          });
        expect(chosen()).toBe("Workspace: demo");
        expect(element.querySelectorAll('[aria-haspopup="menu"] svg')).toHaveLength(2);
        expect(items()).toStrictEqual([
          "demo true",
          "site false",
          "No workspace false",
          "New workspace… entry",
        ]);
        expect(
          [...element.querySelectorAll('[role="menu"] > *, [role="menu"] [role="group"] > *')]
            .map((each) => each.getAttribute("role"))
            .filter((role) => role !== "group"),
        ).toStrictEqual([
          "menuitemradio",
          "menuitemradio",
          "separator",
          "menuitemradio",
          "menuitem",
        ]);
        expect(element.textContent).toContain("/tmp/demo");
        expect(element.textContent).toContain("⏎ send · ⇧⏎ newline");
        yield* drafts.update(s1, (draft) => ({ ...draft, text: "hello" }));
        yield* choose(site.id);
        yield* settled(() => text() === "What should we do in site?");
        expect([text(), chosen()]).toStrictEqual(["What should we do in site?", "Workspace: site"]);
        expect(element.textContent).toContain("/tmp/site");
        expect(yield* drafts.of(s1)).toMatchObject({
          start: { workspace: site.id, model: fable },
          text: "hello",
        });

        yield* SubscriptionRef.set(workspaces, [demo]);
        yield* settled(() => text() === "What should we do?");
        expect([text(), chosen()]).toStrictEqual(["What should we do?", "Choose a workspace"]);
        expect(items()).toStrictEqual(["demo false", "No workspace false", "New workspace… entry"]);
        yield* choose(demo.id);
        yield* settled(() => text() === "What should we do in demo?");
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
        expect(items()).toStrictEqual(["demo true", "No workspace false", "New workspace… entry"]);
        yield* choose("none");
        yield* settled(() => chosen() === "Workspace: No workspace");
        expect(chosen()).toBe("Workspace: No workspace");
        expect(element.querySelector('[aria-haspopup="menu"]')?.textContent).toBe("No workspace");
        expect([text(), (yield* drafts.of(s1)).start?.workspace]).toStrictEqual([
          "What should we do?",
          "none",
        ]);
        expect(items()).toStrictEqual(["demo false", "No workspace true", "New workspace… entry"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that the draft was discarded, without a message field, and Undo brings the page back and asks the window to go to its message field",
    () =>
      Effect.gen(function* () {
        const { element, drafts, text, opened } = yield* newSession;
        yield* drafts.update(s1, (draft) => ({ ...draft, text: "hello" }));
        yield* drafts.discard(s1);
        yield* settled(() => messageField(element) === null);
        expect(messageField(element)).toBeNull();
        expect(element.querySelector('[role="status"]')?.textContent).toBe(
          "This draft was discarded.",
        );
        clickText(element, "Undo");
        yield* settled(() => opened.length === 1);
        yield* idle;
        expect(text()).toBe("What should we do in demo?");
        expect(fieldText(messageField(element))).toBe("hello");
        expect(opened).toStrictEqual([
          {
            feature: "pico/conversation-ui/conversation",
            props: { session: s1 },
            where: "replace",
          },
        ]);
      }).pipe(Effect.scoped),
  );
});
