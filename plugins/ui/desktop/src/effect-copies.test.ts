import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import * as BrowserHost from "effect/ui/html/BrowserHost";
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
    show: (component: ReturnType<typeof page.commandButton>) =>
      Effect.gen(function* () {
        const element = new Window().document.createElement("div");
        yield* BrowserHost.mountEffect(component, {}, element as never, { head: false });
        return () => element.querySelector("button")?.click();
      }).pipe(Effect.provideService(Scheduler.Scheduler, scheduler)),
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
    ["throws", Effect.die(new Error("the body threw"))],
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
