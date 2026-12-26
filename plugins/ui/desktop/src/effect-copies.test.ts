import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import type * as Component from "effect/ui/Component";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import type * as Html from "effect/ui/html/Html";
import * as HtmlScheduler from "effect/ui/html/HtmlScheduler";
import { Window } from "happy-dom";
import { tempDir } from "@usepico/kernel/testing";
import * as page from "../test/command-button.ts";

const plugin = Effect.gen(function* () {
  const outdir = yield* tempDir;
  const { outputs } = yield* Effect.promise(() =>
    Bun.build({
      entrypoints: [`${import.meta.dirname}/../test/command-button.ts`],
      target: "browser",
      format: "esm",
      outdir,
    }),
  );
  const [bundle] = outputs;
  if (bundle === undefined) return yield* Effect.die("bundling the button made no file");
  return yield* Effect.promise((): Promise<typeof page> => import(bundle.path));
});

// A page whose time budget is always spent, so that a fiber that keeps to the budget gives way at
// its first step while another one waits for its turn.
const spentPage = Effect.gen(function* () {
  const scheduler = HtmlScheduler.make({ budget: 0 });
  const done = yield* Deferred.make<void>();
  const ran: { steps: number; stepsBeforeOther: number | null } = {
    steps: 0,
    stepsBeforeOther: null,
  };
  return {
    ran,
    done: Deferred.await(done),
    steps: (count: number) =>
      Effect.forEach(
        Array.from({ length: count }),
        () =>
          Effect.sync(() => {
            ran.steps += 1;
          }),
        { discard: true },
      ).pipe(Effect.andThen(Deferred.succeed(done, undefined)), Effect.asVoid),
    // Shows the component, and answers what clicks its button.
    show: <Model>(
      component: Component.Component<
        string,
        {},
        Model,
        { readonly _tag: "Clicked" },
        never,
        never,
        Html.Elements
      >,
    ) =>
      Effect.gen(function* () {
        const element = new Window().document.createElement("div");
        yield* BrowserHost.mountEffect(component, {}, element as never, { head: false });
        return () => element.querySelector("button")?.click();
      }).pipe(Effect.provideService(Scheduler.Scheduler, scheduler)),
    // Waits until no fiber of the page has work left: a fiber at priority 1 runs only then.
    settled: Effect.provideService(Effect.yieldNowWith(1), Scheduler.Scheduler, scheduler),
    otherWaits: () =>
      Effect.runForkWith(Context.make(Scheduler.Scheduler, scheduler))(
        Effect.andThen(
          Effect.yieldNow,
          Effect.sync(() => void (ran.stepsBeforeOther = ran.steps)),
        ),
      ),
  };
});

const copies = [
  ["the page's copy", Effect.succeed(page)],
  ["a copy of its own", plugin],
] as const;

describe("a Command of a component that uses effect from its own bundle", () => {
  it.effect.each(copies)(
    "with %s, runs to its end before the click returns, though the page's time budget is spent",
    ([, copy]) =>
      Effect.gen(function* () {
        const { commandButton } = yield* copy;
        const { otherWaits, ran, show, steps } = yield* spentPage;
        const click = yield* show(commandButton({ clicked: steps(100), subscribed: Effect.void }));
        otherWaits();
        click();
        expect({ ...ran }).toEqual({ steps: 100, stepsBeforeOther: null });
      }),
  );

  it.effect.each(copies)(
    "with %s, gives way to the page before the end of a body of many steps",
    ([, copy]) =>
      Effect.gen(function* () {
        const { commandButton } = yield* copy;
        const { done, otherWaits, ran, show, steps } = yield* spentPage;
        const click = yield* show(
          commandButton({ clicked: steps(10_000), subscribed: Effect.void }),
        );
        otherWaits();
        click();
        expect(ran.steps).toBeGreaterThan(100);
        expect(ran.steps).toBeLessThan(10_000);
        yield* done;
        expect(ran.stepsBeforeOther ?? ran.steps).toBeLessThan(ran.steps);
      }),
  );

  it.effect.each([
    [
      "throws",
      Effect.sync(() => {
        throw new Error("the body threw");
      }),
    ],
    ["is interrupted", Effect.interrupt],
  ] as const)(
    "whose body %s leaves a fiber started outside an event on the page's time budget",
    ([, clicked]) =>
      Effect.gen(function* () {
        const { commandButton } = yield* plugin;
        const { done, otherWaits, ran, show, steps } = yield* spentPage;
        const click = yield* show(commandButton({ clicked, subscribed: Effect.void }));
        click();
        yield* show(commandButton({ clicked: Effect.void, subscribed: steps(100) }));
        otherWaits();
        yield* done;
        expect(ran.stepsBeforeOther ?? ran.steps).toBeLessThan(ran.steps);
      }),
  );
});

const renders = [
  ["adds its element", "added", 0],
  ["gives it new args", "changed", 1],
  ["removes its element", "removed", 2],
] as const;

describe("a Mount of a component that uses effect from its own bundle", () => {
  it.effect.each(
    copies.flatMap(([name, copy]) => renders.map((render) => [name, ...render, copy] as const)),
  )(
    "with %s, has done its work when the render that %s returns, though the page's time budget is spent",
    ([, , work, clicksBefore, copy]) =>
      Effect.gen(function* () {
        const { mountButton } = yield* copy;
        const { ran, settled, show, steps } = yield* spentPage;
        const idle = { added: Effect.void, changed: Effect.void, removed: Effect.void };
        const click = yield* show(mountButton({ ...idle, [work]: steps(100) }));
        for (let clicks = 0; clicks < clicksBefore; clicks++) {
          click();
          yield* settled;
        }
        expect(ran.steps).toBe(0);
        // The click renders in a microtask, and a fiber that gave way goes on in a later task.
        const stepsAfterRender = yield* Effect.promise(async () => {
          click();
          await Promise.resolve();
          return ran.steps;
        });
        expect(stepsAfterRender).toBe(100);
      }),
  );
});
