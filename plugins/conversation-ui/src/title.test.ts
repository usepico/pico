import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as Query from "effect/ui/Query";
import conversationUi from "@usepico/conversation-ui/ui";
import { InputId } from "@usepico/loop/api";
import { Entry, Seq, SessionId } from "@usepico/transcript/api";
import {
  type Draft,
  DraftMessageState,
  Drafts,
  Entries,
  EntriesFailed,
  type UiPlugin,
} from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { WorkspaceId } from "@usepico/workspaces/api";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const other = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
const demo = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 100 }));

const entry = (seq: number, kind: string, data: Entry["data"]): Entry =>
  Entry.make({ seq: Seq.make(seq), session, at: seq, kind, key: null, data });
const input = (seq: number, text: string, more: { readonly notice?: true } = {}) =>
  entry(seq, "input", { from: "pico/server", text, ...more });
const run = (seq: number) => entry(seq, "run-end", { _tag: "Done" });
const model = entry(1, "model", { model: { provider: "acme", model: "d-1" } });

const typed = (text: string) => (draft: Draft) => ({ ...draft, text });
const withMessage = (tag: "Sending" | "Failed") => (draft: Draft) => ({
  ...draft,
  messages: [
    {
      id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
      text: "hello\nto you",
      images: [],
      state:
        tag === "Sending"
          ? DraftMessageState.Sending()
          : DraftMessageState.Failed({ reason: "pico/server stopped" }),
    },
  ],
});

// The titles the tab of the session gets from now on, over a device that holds the entries it is told to
// and, as the window's does, waits with them while the draft has a start.
const tab = Effect.gen(function* () {
  const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
  const held = yield* SubscriptionRef.make<ReadonlyArray<Entry> | null>(null);
  const ended = yield* Deferred.make<never, EntriesFailed>();
  const entries = Entries.of({
    of: (id) =>
      id === session
        ? SubscriptionRef.changes(held).pipe(
            Stream.filter(Predicate.isNotNull),
            Stream.interruptWhen(Deferred.await(ended)),
          )
        : Stream.die("another session"),
    latest: () => Stream.never,
    load: () => Stream.never,
  });
  const titles: Array<string> = [];
  const [title] = conversationUi.titles;
  if (typeof title?.of !== "function") return yield* Effect.die("the tab has no title of its own");
  const open = title.of({ session }).pipe(
    Stream.runForEach((each) => Effect.sync(() => titles.push(each))),
    Effect.provideContext(
      Context.make(Drafts, drafts).pipe(Context.add(Entries, entries)) as Context.Context<
        UiPlugin.Services | Query.Cache
      >,
    ),
    Effect.forkScoped,
    Effect.andThen(settle),
  );
  return {
    titles,
    open,
    drafts,
    hold: (all: ReadonlyArray<Entry>) => Effect.andThen(SubscriptionRef.set(held, all), settle),
    remove: Effect.andThen(Deferred.fail(ended, EntriesFailed.Deleted()), settle),
    fail: Effect.andThen(
      Deferred.fail(ended, EntriesFailed.Failed({ message: "the disk is busy" })),
      settle,
    ),
    update: (change: (draft: Draft) => Draft) =>
      Effect.andThen(drafts.update(session, change), settle),
  };
});

describe("the title of a conversation's tab", () => {
  it.effect(
    "is the first line of the session's first input that is not a notice, which later inputs and the draft leave, once the device has read the entries, and Deleted session once pico deleted it",
    () =>
      Effect.gen(function* () {
        const { titles, open, hold, remove, update, drafts } = yield* tab;
        yield* drafts.update(other, typed("of another session"));
        yield* update(typed("what I type next"));
        yield* open;
        expect(titles).toStrictEqual([]);
        const first = [
          model,
          input(2, "Job 7 is done", { notice: true }),
          input(3, "\nFix the login\nnow"),
        ];
        yield* hold(first);
        yield* hold([...first, input(4, "Add a dark mode")]);
        yield* update(typed("or that"));
        expect(titles).toStrictEqual(["Fix the login"]);
        yield* remove;
        expect(titles).toStrictEqual(["Fix the login", "Deleted session"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the first line until the device holds the title entry, then that title, which later inputs and the draft leave",
    () =>
      Effect.gen(function* () {
        const { titles, open, hold, update } = yield* tab;
        yield* open;
        const written = [model, input(2, "Why does login time out?"), run(3)];
        yield* hold(written);
        yield* hold([...written, entry(4, "title", { title: "Login timeouts" })]);
        yield* hold([
          ...written,
          entry(4, "title", { title: "Login timeouts" }),
          input(5, "And the retries?"),
        ]);
        yield* update(typed("what I type next"));
        expect(titles).toStrictEqual(["Why does login time out?", "Login timeouts"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is New session while nothing names it, follows the draft, and is Discarded draft while that can come back",
    () =>
      Effect.gen(function* () {
        const { titles, open, update, drafts } = yield* tab;
        yield* drafts.begin(session, demo);
        yield* open;
        yield* update(typed("hel"));
        yield* update(typed("hello"));
        yield* update(typed(""));
        yield* update(typed("hello\nto you"));
        yield* drafts.discard(session);
        yield* settle;
        yield* drafts.restore(session);
        yield* settle;
        expect(titles).toStrictEqual([
          "New session",
          "hel",
          "hello",
          "New session",
          "hello",
          "Discarded draft",
          "hello",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays as its first message goes to pico, in every order of what the draft and the entries tell of it, also when the send fails",
    () =>
      Effect.gen(function* () {
        const orders = [
          ["sent", "created", "written"],
          ["created", "sent", "written"],
          ["created", "written", "sent"],
          ["failed", "created"],
          ["created", "failed"],
        ];
        const sends = orders.flatMap((order) => ["", "next"].map((next) => ({ order, next })));
        for (const { order, next } of sends)
          yield* Effect.gen(function* () {
            const { titles, open, hold, update, drafts } = yield* tab;
            const steps: Readonly<Record<string, Effect.Effect<unknown>>> = {
              created: hold([model]),
              written: hold([model, input(2, "hello\nto you")]),
              sent: update((draft) => ({ ...draft, messages: [] })),
              failed: update(withMessage("Failed")),
            };
            yield* drafts.begin(session, demo);
            yield* open;
            yield* update(typed("hello\nto you"));
            yield* update((draft) => ({ ...withMessage("Sending")(draft), text: next }));
            yield* update((draft) => ({ ...draft, start: null }));
            for (const step of order) yield* steps[step] ?? Effect.die(step);
            expect({ order, next, titles }).toStrictEqual({
              order,
              next,
              titles: ["New session", "hello"],
            });
          }).pipe(Effect.scoped);
      }),
  );

  it.effect(
    "is Session, or what its draft is called, once the entries of a session could not be read",
    () =>
      Effect.gen(function* () {
        const { titles, open, fail, update } = yield* tab;
        yield* open;
        expect(titles).toStrictEqual([]);
        yield* fail;
        yield* update(typed("what I type next"));
        yield* update(typed(""));
        expect(titles).toStrictEqual(["Session", "what I type next", "Session"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is New session when nobody can read the session's first input, as in the session tree, also once a later one came",
    () =>
      Effect.gen(function* () {
        const { titles, open, hold } = yield* tab;
        yield* open;
        const first = [model, entry(2, "input", { text: 7 })];
        yield* hold(first);
        yield* hold([...first, input(3, "Fix the login")]);
        expect(titles).toStrictEqual(["New session"]);
      }).pipe(Effect.scoped),
  );

  it.effect("is New session for a session without an input", () =>
    Effect.gen(function* () {
      const { titles, open, hold } = yield* tab;
      yield* open;
      yield* hold([]);
      yield* hold([model]);
      expect(titles).toStrictEqual(["New session"]);
    }).pipe(Effect.scoped),
  );
});
