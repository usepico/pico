import * as Effect from "effect/Effect";

// The body of index.html, in a document that registers custom properties, which happy-dom's does not.
// Answers the names of the registered ones.
export const phoneDocument = () => {
  document.body.innerHTML =
    '<header id="bar"></header><div id="status"></div><main id="getting"></main><main id="pages"></main><main id="hosts"></main><div id="pair"></div><div id="switcher"></div>' +
    '<script type="application/json" id="content">{"id":"aaaaaaaaaaaa","plugins":[]}</script>';
  // A page that opens slides in over 400 ms, and happy-dom rejects the second animation's finished promise when the end of the
  // first cancels it, after the test. With Reduce Motion a page opens without a slide.
  window.matchMedia = () => ({ matches: true }) as MediaQueryList;
  const registered: Array<string> = [];
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: {
      supports: () => true,
      registerProperty: ({ name }: PropertyDefinition) => registered.push(name),
    },
  });
  return registered;
};

export const textOf = (id: string) => document.getElementById(id)?.textContent ?? "";

export const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(
    Effect.repeat({ until: check, times: 10_000 }),
    Effect.flatMap(() =>
      check()
        ? Effect.void
        : Effect.die(new Error(`settled: the check still fails after 10000 turns`)),
    ),
  );
