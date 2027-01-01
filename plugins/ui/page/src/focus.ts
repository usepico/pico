import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";

const contentLoads = 10_000;

type Want = { readonly content: HTMLElement; readonly intent: boolean; readonly until: number };
type Used = { readonly element: HTMLElement; readonly content: HTMLElement };

const tabOf = (element: Element) => element.closest<HTMLElement>(".pico-tab");
const homeOf = (content: HTMLElement) => content.querySelector<HTMLElement>("[data-autofocus]");
const heirOf = (content: HTMLElement) =>
  content.querySelector<HTMLElement>("[data-focus-heir]") ?? homeOf(content);

const isTyping = (element: Element | null) =>
  element?.matches("input, textarea, [contenteditable]") === true;

const isSeen = (element: HTMLElement) => element.checkVisibility({ visibilityProperty: true });

const isShown = (content: HTMLElement) => isSeen(content) && content.closest("[inert]") === null;

const isGone = (element: HTMLElement) => !isSeen(element) || element.matches(":disabled");

export const keepFocus = Effect.gen(function* () {
  let want: Want | null = null;
  let actedAt = 0;
  let used: Used | null = null;
  let ours: Element | null = null;

  const use = (element: HTMLElement | null) => {
    const content = element === null ? null : tabOf(element);
    used = element === null || content === null ? null : { element, content };
  };

  const move = (target: HTMLElement) => {
    ours = target;
    target.focus();
    ours = null;
    return document.activeElement === target;
  };

  const settle = () => {
    if (want === null) return;
    if (
      want.intent &&
      performance.now() > want.until &&
      !want.content.contains(document.activeElement)
    )
      return watch(null);
    const target = want.intent ? homeOf(want.content) : heirOf(want.content);
    if (target === null) {
      if (want.until === Infinity) want = { ...want, until: performance.now() + contentLoads };
      return;
    }
    if (document.activeElement !== target && !move(target)) return;
    if (!want.intent) watch(null);
    else want = { ...want, until: Infinity };
  };

  const sizes = new ResizeObserver(settle);

  const watch = (next: Want | null) => {
    sizes.disconnect();
    want = next;
    if (next === null) return;
    sizes.observe(next.content);
    settle();
  };

  const reconcile = () => {
    if (want !== null) return settle();
    if (used === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    if (isGone(used.element) && isShown(used.content))
      watch({ content: used.content, intent: false, until: performance.now() + contentLoads });
  };

  // A microtask would run between the blur of the old element and a frame taking the focus, when the intent would take it back. iOS opens the keyboard only for a focus() inside the tap's own microtasks, so rule 2 runs in the microtask.
  const later = yield* FiberHandle.runtime(yield* FiberHandle.make<void>())<never>();
  const mutations = new MutationObserver(() => {
    if (want?.intent === true)
      later(Effect.andThen(Effect.yieldNow, Effect.sync(reconcile)), { onlyIfMissing: true });
    else reconcile();
  });
  mutations.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "hidden",
      "disabled",
      "style",
      "class",
      "inert",
      "data-autofocus",
      "data-focus-heir",
    ],
  });

  const typed = () => {
    if (want?.intent === true && want.content.contains(document.activeElement)) watch(null);
  };

  const handlers: Array<readonly [EventTarget, string, (event: Event) => void]> = [];
  const on = (type: string, handler: (event: Event) => void, at: EventTarget = document) => {
    at.addEventListener(type, handler, true);
    handlers.push([at, type, handler]);
  };
  on("pointerdown", ({ target }) => {
    actedAt = performance.now();
    watch(null);
    const pressed =
      target instanceof Element ? target.closest<HTMLElement>("[data-focus-handover]") : null;
    use(pressed ?? (document.activeElement as HTMLElement | null));
  });
  on("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Tab") actedAt = performance.now();
    typed();
  });
  on("input", typed);
  on("focusin", ({ target }) => {
    if (target !== ours) watch(null);
    use(target instanceof HTMLElement ? target : null);
  });
  on("focusout", ({ target }) => {
    queueMicrotask(() => {
      if (used?.element !== target || !(target instanceof HTMLElement)) return;
      if (isGone(target)) reconcile();
      else used = null;
    });
  });
  on(
    "blur",
    () => {
      if (document.activeElement instanceof HTMLIFrameElement) {
        actedAt = performance.now();
        watch(null);
      }
    },
    window,
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const [at, type, handler] of handlers) at.removeEventListener(type, handler, true);
      mutations.disconnect();
      watch(null);
    }),
  );

  const stale = (asked: number | undefined) => asked !== undefined && actedAt > asked;

  return {
    opened: (content: HTMLElement, asked?: number) => {
      if (stale(asked)) return;
      if (!navigator.userActivation.isActive || isTyping(document.activeElement)) return;
      watch({ content, intent: true, until: performance.now() + contentLoads });
    },
    shown: (
      content: HTMLElement,
      title: () => HTMLElement | null,
      pull = false,
      asked?: number,
    ) => {
      if (stale(asked)) return;
      const home = homeOf(content);
      const inside = content.contains(document.activeElement);
      if (inside && (!pull || home === null || document.activeElement === home)) return;
      if (home === null) {
        const target = title();
        if (target !== null) move(target);
      }
      watch({ content, intent: true, until: performance.now() + contentLoads });
    },
  };
});

export type FocusApi = Effect.Success<typeof keepFocus>;
