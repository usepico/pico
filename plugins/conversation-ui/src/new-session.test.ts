// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { messageField, settled, typeInto } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { InputId } from "@usepico/loop/api";
import { Daemon, type Draft, DraftMessageState, Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { Workspace } from "@usepico/workspaces/api";
import type { HTMLSelectElement, Window } from "happy-dom";
import { clickText, daemonDouble, idle, rowsOf, said, show } from "../test/conversation.ts";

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
  const select = () => shown.element.querySelector("select") as HTMLSelectElement | null;
  yield* settled(() => text() === "What should we do in demo?");
  return { ...double, ...shown, drafts, workspaces, text, select };
});

describe("the page of a session pico does not have", () => {
  it.effect(
    "asks what to do in the draft's workspace, says that the session starts once the message is on its way, and then is the conversation, all with one message field that keeps its focus and its text",
    () =>
      Effect.gen(function* () {
        const { element, drafts, text, select, commit } = yield* newSession;
        const field = messageField(element);
        if (field === null) return yield* Effect.die("no message field");
        const label = () => element.querySelector("section")?.getAttribute("aria-label");
        expect([text(), label()]).toStrictEqual(["What should we do in demo?", "New session"]);
        field.focus();
        typeInto(field, "hello");
        yield* drafts.update(s1, sending);
        yield* settled(() => text() === "Starting the session…");
        expect([text(), select()]).toStrictEqual(["Starting the session…", null]);
        typeInto(field, "and then");
        yield* drafts.update(s1, (draft) => ({ ...draft, start: null }));
        yield* commit([said("hello", 1_000)]);
        yield* settled(() => rowsOf(element).length === 1);
        expect(rowsOf(element)).toStrictEqual(["pico/conversation-ui/user: User hello"]);
        expect(label()).toBe(`Session ${s1}`);
        expect(messageField(element)).toBe(field);
        expect(dom.document.activeElement).toBe(field);
        expect(field.value).toBe("and then");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets the user choose the workspace by its name, beside the folder of the chosen one, and asks for another one while the draft's is not open",
    () =>
      Effect.gen(function* () {
        const { element, drafts, workspaces, text, select } = yield* newSession;
        const options = () => [...(select()?.options ?? [])].map(({ textContent }) => textContent);
        const choose = (value: string) => {
          const field = select();
          if (field === null) throw new Error("no workspace choice");
          field.value = value;
          field.dispatchEvent(new dom.Event("change", { bubbles: true }));
        };
        expect(select()?.getAttribute("aria-label")).toBe("Workspace");
        expect([options(), select()?.value]).toStrictEqual([["demo", "site"], demo.id]);
        expect(element.textContent).toContain("/tmp/demo");
        yield* drafts.update(s1, (draft) => ({ ...draft, text: "hello" }));
        choose(site.id);
        yield* settled(() => text() === "What should we do in site?");
        expect([text(), select()?.value]).toStrictEqual(["What should we do in site?", site.id]);
        expect(element.textContent).toContain("/tmp/site");
        expect(yield* drafts.of(s1)).toMatchObject({
          start: { workspace: site.id, model: fable },
          text: "hello",
        });

        yield* SubscriptionRef.set(workspaces, [demo]);
        yield* settled(() => text() === "What should we do?");
        expect([text(), options(), select()?.value]).toStrictEqual([
          "What should we do?",
          ["Choose a workspace", "demo"],
          "",
        ]);
        choose(demo.id);
        yield* settled(() => text() === "What should we do in demo?");
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
        expect(options()).toStrictEqual(["demo"]);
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
        expect(messageField(element)?.value).toBe("hello");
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
