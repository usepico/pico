// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as Query from "effect/ui/Query";
import { composerUi } from "@usepico/composer-ui/testing";
import { Daemon, Drafts, Layout, UiPlugin } from "@usepico/ui/client";
import { type Kept, memoryCopies, memoryDrafts, memoryTabs, noEntries } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import { RestrictedBar } from "./api.ts";
import restrictedUi from "./ui.ts";

const dom = globalThis as unknown as Window;

const Root = Html.component({
  name: "Root",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.div(RestrictedBar.render(h, { key: "bar", props: {}, fallback: () => h.p("...") })),
});

const restricted = (id: string) => ({
  id,
  failures: [
    {
      restricted: false,
      at: "2027-01-01T00:00:00.000Z",
      ended: "exited with code 79 before it was ready",
      code: 79,
      problems: ['tool "count_things" is in both pico/automation-tools and me/clash'],
    },
  ],
  home: "/home/pico",
  log: "/home/pico/logs/launcher.log",
});

const fable = { provider: "acme", model: "fable" };

// A pico that answers the calls the bar and the composer's send make, and records them.
const pico = (state: { restricted: ReturnType<typeof restricted> | null; restart: unknown }) => {
  const calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  const daemon = {
    call: (action: { name: string }, input: Record<string, unknown>) => {
      calls.push({ name: action.name, input });
      switch (action.name) {
        case "pico/daemon/plugins":
          return Effect.succeed({
            page: "0123456789ab",
            plugins: [],
            restricted: state.restricted,
          });
        case "pico/daemon/restart":
          return Effect.succeed(state.restart);
        case "pico/workspaces/open":
          return Effect.succeed({ _tag: "Opened", cwd: "/tmp/session" });
        case "pico/loop/create":
          return Effect.succeed({ _tag: "Created" });
        default:
          return Effect.succeed({ _tag: "Sent" });
      }
    },
    subscribe: () => Stream.never,
  };
  return { calls, daemon };
};

const settle = Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("500 millis")), {
  times: 12,
});

const windowOn = (
  double: ReturnType<typeof pico>,
  copies: Map<string, Map<string, Kept>>,
  model: typeof fable | null = fable,
) =>
  Effect.gen(function* () {
    const opened: Array<Parameters<typeof Layout.make>[0]> = [];
    const held = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
    if (model !== null) yield* held.chose(model);
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, double.daemon as never),
      memoryCopies(copies),
      Layer.succeed(Drafts, held),
      memoryTabs(),
      Query.layer(),
      noEntries,
      Layout.toLayer((args) => Effect.sync(() => void opened.push(args))),
      Layer.succeed(UiPlugin.Loaded, { changes: Stream.never, openers: Stream.never }),
    );
    const context = (yield* Layer.build(
      Layer.merge(restrictedUi.features, composerUi.features).pipe(Layer.provide(services)),
    )) as Context.Context<RestrictedBar>;
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, {}, element as never, { head: false }).pipe(
      Effect.provideContext(context),
    );
    yield* settle;
    const byTestId = (id: string) =>
      element.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
    return { element, opened, byTestId, drafts: held };
  });

describe("the Restricted button in the top bar", () => {
  it.effect("draws nothing while pico runs normally", () =>
    Effect.gen(function* () {
      const window = yield* windowOn(pico({ restricted: null, restart: null }), new Map());
      expect(window.byTestId("restricted-ui/button")).toBeNull();
      expect(window.byTestId("restricted-ui/card")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the card by itself with the failures in full, keeps the button once it is closed, and opens again only for another restricted start",
    () =>
      Effect.gen(function* () {
        const copies = new Map<string, Map<string, Kept>>();
        const state = {
          restricted: restricted("start-1") as ReturnType<typeof restricted> | null,
          restart: null,
        };
        const first = yield* windowOn(pico(state), copies);
        expect(first.byTestId("restricted-ui/card")?.textContent).toContain("pico runs restricted");
        expect(first.byTestId("restricted-ui/failures")?.textContent).toContain(
          'tool "count_things" is in both pico/automation-tools and me/clash',
        );
        first.byTestId("restricted-ui/button")?.click();
        yield* settle;
        expect(first.byTestId("restricted-ui/card")).toBeNull();
        expect(first.byTestId("restricted-ui/button")).not.toBeNull();

        const second = yield* windowOn(pico(state), copies);
        expect(second.byTestId("restricted-ui/button")).not.toBeNull();
        expect(second.byTestId("restricted-ui/card")).toBeNull();

        state.restricted = restricted("start-2");
        const later = yield* windowOn(pico(state), copies);
        expect(later.byTestId("restricted-ui/card")).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows why Restart pico refused, keeps the button there to press again, and sends nothing else",
    () =>
      Effect.gen(function* () {
        const refused = {
          _tag: "Refused",
          message: "/home/pico/user/pico.toml: expected a table. pico keeps running.",
        };
        const double = pico({ restricted: restricted("start-1"), restart: refused });
        const window = yield* windowOn(double, new Map());
        const restart = () =>
          [...window.element.querySelectorAll("button")].find(
            (each) => each.textContent === "Restart pico",
          ) as unknown as HTMLButtonElement;
        restart().click();
        yield* settle;
        expect(window.byTestId("restricted-ui/refusal")?.textContent).toBe(refused.message);
        expect(restart().disabled).toBe(false);
        expect(double.calls.filter(({ name }) => name === "pico/daemon/restart")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts one session with the failures as its first message when Ask pico to fix it is pressed twice at once, and shows that session",
    () =>
      Effect.gen(function* () {
        const double = pico({ restricted: restricted("start-1"), restart: null });
        const window = yield* windowOn(double, new Map());
        const ask = [...window.element.querySelectorAll("button")].find(
          (each) => each.textContent === "Ask pico to fix it",
        ) as unknown as HTMLButtonElement;
        ask.click();
        ask.click();
        yield* settle;
        const names = double.calls
          .map(({ name }) => name)
          .filter((name) => name !== "pico/daemon/plugins");
        expect(names).toStrictEqual(["pico/workspaces/open", "pico/loop/create", "pico/loop/send"]);
        const sent = double.calls.find(({ name }) => name === "pico/loop/send")?.input;
        expect(sent?.["text"]).toContain(
          'tool "count_things" is in both pico/automation-tools and me/clash',
        );
        expect(sent?.["text"]).toContain("/home/pico/logs/launcher.log");
        expect(
          double.calls.find(({ name }) => name === "pico/workspaces/open")?.input,
        ).toMatchObject({
          workspace: null,
        });
        expect(window.opened.length).toBeGreaterThan(0);
        for (const tab of window.opened)
          expect(tab).toMatchObject({
            feature: "pico/conversation-ui/conversation",
            props: { session: sent?.["session"] },
          });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the text in the new session's field and says why when no model is chosen, and sends nothing",
    () =>
      Effect.gen(function* () {
        const double = pico({ restricted: restricted("start-1"), restart: null });
        const window = yield* windowOn(double, new Map(), null);
        const ask = [...window.element.querySelectorAll("button")].find(
          (each) => each.textContent === "Ask pico to fix it",
        ) as unknown as HTMLButtonElement;
        ask.click();
        yield* settle;
        expect(double.calls.map(({ name }) => name)).not.toContain("pico/loop/send");
        expect(window.byTestId("restricted-ui/note")?.textContent).toContain("no model is chosen");
        const [tab] = window.opened;
        const session = (tab?.props as { session: string } | undefined)?.session ?? "";
        const draft = yield* window.drafts.of(session as never);
        expect(draft.text).toContain('tool "count_things"');
        expect(draft.messages).toStrictEqual([]);
        expect(ask.disabled).toBe(false);
      }).pipe(Effect.scoped),
  );
});
