// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { keepFocus } from "./focus.ts";

const tab = () => {
  const content = document.createElement("div");
  content.className = "pico-tab";
  document.body.append(content);
  return content;
};

const add = (parent: HTMLElement, tag: string, attributes: Record<string, string> = {}) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (tag === "h2") element.tabIndex = -1;
  parent.append(element);
  return element;
};

const home = (parent: HTMLElement, label = "Field") =>
  add(parent, "textarea", { "aria-label": label, "data-autofocus": "" });

const heir = (parent: HTMLElement, label = "Question") =>
  add(parent, "h2", { "aria-label": label, "data-focus-heir": "" });

const label = () => document.activeElement?.getAttribute("aria-label");

const mutated = Effect.yieldNow.pipe(Effect.repeat({ times: 5 }), Effect.asVoid);

const activation = (isActive: boolean) =>
  Object.assign(navigator, { userActivation: { isActive } });

const watched = (element: HTMLElement) => {
  const attempts = { count: 0 };
  element.focus = () => void (attempts.count += 1);
  return attempts;
};

const lostFocus = (element: HTMLElement) => {
  element.remove();
  element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
};

afterEach(() => {
  Reflect.deleteProperty(document, "activeElement");
  document.body.innerHTML = "";
  activation(false);
});

describe("the intent of an opened tab", () => {
  it.effect("moves the focus to the home when it appears after the tab opened", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        focus.opened(content);
        expect(document.activeElement).toBe(document.body);
        home(content);
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  it.effect("moves to a home that a card adds above the one it landed in", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        const field = home(content);
        focus.opened(content);
        expect(document.activeElement).toBe(field);
        const answer = home(content, "Answer");
        content.prepend(answer);
        yield* mutated;
        expect(label()).toBe("Answer");
      }),
    ),
  );

  it.effect("takes nothing while the person types in a field or has not acted", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const focus = yield* keepFocus;
        const content = tab();
        home(content);
        const typing = add(document.body, "textarea", { "aria-label": "Typing" });
        typing.focus();
        activation(true);
        focus.opened(content);
        yield* mutated;
        expect(label()).toBe("Typing");
        typing.blur();
        activation(false);
        focus.opened(content);
        yield* mutated;
        expect(document.activeElement).toBe(document.body);
      }),
    ),
  );

  for (const end of ["pointerdown", "focus elsewhere", "key in the home"] as const)
    it.effect(`ends with ${end}, so a later home is not taken`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          activation(true);
          const focus = yield* keepFocus;
          const content = tab();
          const field = home(content);
          focus.opened(content);
          expect(document.activeElement).toBe(field);
          const other = add(document.body, "button", { "aria-label": "Other" });
          if (end === "pointerdown")
            other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
          if (end === "focus elsewhere") other.focus();
          if (end === "key in the home")
            field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
          content.prepend(home(content, "Later"));
          yield* mutated;
          expect(document.activeElement).toBe(end === "focus elsewhere" ? other : field);
        }),
      ),
    );

  it.effect("keeps the intent through a key pressed before the focus has landed", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        focus.opened(content);
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        home(content);
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );
});

describe("an intent that never gets a home", () => {
  const later = (ms: number) => {
    const real = performance.now.bind(performance);
    const start = real();
    performance.now = () => start + ms;
    return Effect.addFinalizer(() =>
      Effect.sync(() => {
        performance.now = real;
      }),
    );
  };

  for (const [after, taken] of [
    [9_000, "Field"],
    [11_000, null],
  ] as const)
    it.effect(
      `${taken === null ? "does not take" : "still takes"} a home that appears after ${after / 1000} s`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            activation(true);
            const focus = yield* keepFocus;
            const content = tab();
            focus.opened(content);
            yield* later(after);
            home(content);
            yield* mutated;
            if (taken === null) expect(document.activeElement).toBe(document.body);
            else expect(label()).toBe(taken);
          }),
        ),
    );

  it.effect("keeps an intent that landed, however old", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        home(content);
        focus.opened(content);
        yield* later(60_000);
        content.prepend(home(content, "Answer"));
        yield* mutated;
        expect(label()).toBe("Answer");
      }),
    ),
  );
});

describe("the tab a shortcut shows", () => {
  it.effect("puts the focus on the title until the home appears, then in the home", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const focus = yield* keepFocus;
        const content = tab();
        const title = add(document.body, "button", { "aria-label": "Title" });
        focus.shown(content, () => title);
        expect(label()).toBe("Title");
        home(content);
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  it.effect("leaves a focus inside the tab, unless it pulls to the home", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const focus = yield* keepFocus;
        const content = tab();
        const field = home(content);
        const inside = add(content, "button", { "aria-label": "Inside" });
        inside.focus();
        focus.shown(content, () => null);
        yield* mutated;
        expect(label()).toBe("Inside");
        focus.shown(content, () => null, true);
        expect(document.activeElement).toBe(field);
      }),
    ),
  );
});

describe("a command that asks for the focus before its tab exists", () => {
  const started = Effect.gen(function* () {
    const focus = yield* keepFocus;
    const content = tab();
    const title = add(document.body, "button", { "aria-label": "Title" });
    const toggle = add(document.body, "button", { "aria-label": "Toggle" });
    toggle.focus();
    return { focus, content, title: () => title, toggle };
  });

  it.effect("gives the tab the focus when the person did nothing, also after keys", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { focus, content, title } = yield* started;
        const asked = performance.now();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        focus.shown(content, title, true, asked);
        expect(label()).toBe("Title");
      }),
    ),
  );

  for (const act of ["pointerdown", "Tab"] as const)
    it.effect(`leaves the focus where it is after a ${act} by the person`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { focus, content, title, toggle } = yield* started;
          const asked = performance.now();
          if (act === "pointerdown")
            toggle.dispatchEvent(new Event("pointerdown", { bubbles: true }));
          else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
          focus.shown(content, title, true, asked);
          home(content);
          yield* mutated;
          expect(document.activeElement).toBe(toggle);
        }),
      ),
    );

  it.effect("is not ended by a menu that gives the focus back while the command runs", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { focus, content, title, toggle } = yield* started;
        const asked = performance.now();
        const menu = add(document.body, "input", { "aria-label": "Menu" });
        menu.focus();
        toggle.focus();
        focus.shown(content, title, true, asked);
        expect(label()).toBe("Title");
      }),
    ),
  );

  for (const order of ["older first", "newer first"])
    it.effect(`gives each command's tab the focus when the answers come ${order}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const { focus, content, title, toggle } = yield* started;
          const other = tab();
          const older = performance.now();
          const newer = performance.now();
          const [first, second] = order === "older first" ? [older, newer] : [newer, older];
          focus.shown(content, title, true, first);
          expect(label()).toBe("Title");
          toggle.focus();
          focus.shown(other, () => toggle, true, second);
          expect(document.activeElement).toBe(toggle);
          home(other);
          yield* mutated;
          expect(document.activeElement?.getAttribute("aria-label")).toBe("Field");
        }),
      ),
    );

  it.effect("leaves the focus when the person pressed after only one of two commands began", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { focus, content, title, toggle } = yield* started;
        const older = performance.now();
        toggle.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        const newer = performance.now();
        focus.shown(content, title, true, older);
        expect(document.activeElement).toBe(toggle);
        focus.shown(content, title, true, newer);
        expect(label()).toBe("Title");
      }),
    ),
  );

  it.effect("counts a press in the instant the command began as before it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { focus, content, title } = yield* started;
        const real = performance.now.bind(performance);
        performance.now = () => 5;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            performance.now = real;
          }),
        );
        document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        focus.shown(content, title, true, 5);
        expect(label()).toBe("Title");
      }),
    ),
  );

  it.effect("leaves an open with no asked time as it was", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { focus, content, title } = yield* started;
        document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        focus.shown(content, title, true);
        expect(label()).toBe("Title");
      }),
    ),
  );
});

describe("a focused element that went away", () => {
  it.effect(
    "moves the focus to the heir of its tab, before the home, within the microtasks of the change",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* keepFocus;
          const content = tab();
          home(content, "Answer");
          heir(content);
          const field = add(content, "textarea", { "aria-label": "Message" });
          field.focus();
          lostFocus(field);
          yield* Effect.promise(async () => {
            for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
          });
          expect(label()).toBe("Question");
        }),
      ),
  );

  it.effect("falls back to the home, and waits for an heir that comes later", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        const button = add(content, "button", { "aria-label": "Close" });
        button.focus();
        lostFocus(button);
        yield* mutated;
        expect(document.activeElement).toBe(document.body);
        home(content);
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  it.effect("stops waiting for an heir when the person clicks empty space", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        const button = add(content, "button", { "aria-label": "Close" });
        button.focus();
        lostFocus(button);
        yield* mutated;
        document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        home(content);
        yield* mutated;
        expect(document.activeElement).toBe(document.body);
      }),
    ),
  );

  it.effect("still counts a field that was clicked again while it had the focus", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        home(content);
        const button = add(content, "button", { "aria-label": "Close" });
        button.focus();
        button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        button.remove();
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  it.effect("notices an element that goes without any focus event, as WebKit does", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        home(content);
        const button = add(content, "button", { "aria-label": "Close" });
        button.focus();
        button.remove();
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  for (const [how, hide] of [
    ["disabled", (element: HTMLElement) => element.setAttribute("disabled", "")],
    ["display none", (element: HTMLElement) => void (element.style.display = "none")],
  ] as const)
    it.effect(
      `notices an element that is ${how} when the browser blurs it at the next rendering update`,
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* keepFocus;
            const content = tab();
            home(content);
            const button = add(content, "button", { "aria-label": "Close" });
            button.focus();
            if (how === "disabled") {
              button.blur();
              hide(button);
            } else {
              hide(button);
              yield* mutated;
              button.blur();
            }
            yield* mutated;
            expect(label()).toBe("Field");
          }),
        ),
    );

  it.effect("notices a control pressed without taking the focus, as on the phone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        home(content);
        const button = add(content, "button", { "aria-label": "Close", "data-focus-handover": "" });
        button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        button.remove();
        yield* mutated;
        expect(label()).toBe("Field");
      }),
    ),
  );

  it.effect("moves nothing for a control pressed without the attribute, as on the phone", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        home(content);
        const button = add(content, "button", { "aria-label": "Copy" });
        button.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        button.remove();
        yield* mutated;
        expect(document.activeElement).toBe(document.body);
      }),
    ),
  );

  it.effect("moves nothing when the person let go of the focus, or moved it elsewhere", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        home(content);
        const letGo = add(content, "button", { "aria-label": "Let go" });
        letGo.focus();
        letGo.blur();
        letGo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        yield* mutated;
        letGo.style.display = "none";
        yield* mutated;
        expect(document.activeElement).toBe(document.body);

        const used = add(content, "button", { "aria-label": "Used" });
        used.focus();
        const row = add(document.body, "button", { "aria-label": "Row" });
        row.focus();
        lostFocus(used);
        yield* mutated;
        expect(label()).toBe("Row");
      }),
    ),
  );

  const hiding: Record<string, (space: HTMLElement) => void> = {
    "display none": (space) => (space.style.display = "none"),
    "visibility hidden": (space) => (space.style.visibility = "hidden"),
    inert: (space) => space.setAttribute("inert", ""),
  };
  for (const [how, hide] of Object.entries(hiding))
    it.effect(`moves nothing for an element of a tab in a Space that is ${how}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* keepFocus;
          const space = add(document.body, "div");
          const content = tab();
          space.append(content);
          const attempts = watched(home(content));
          const button = add(content, "button", { "aria-label": "Close" });
          button.focus();
          hide(space);
          button.setAttribute("disabled", "");
          yield* mutated;
          expect(attempts.count).toBe(0);
        }),
      ),
    );

  it.effect(
    "leaves a control that becomes inert inside its tab to the form that returns the focus itself",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* keepFocus;
          const content = tab();
          const field = home(content);
          const form = add(content, "div");
          const control = add(form, "button", { "aria-label": "Name" });
          control.focus();
          form.setAttribute("inert", "");
          control.blur();
          yield* mutated;
          expect(document.activeElement).not.toBe(field);
        }),
      ),
  );

  it.effect("stops waiting for an heir once the person presses or moves the focus", () =>
    Effect.scoped(
      Effect.gen(function* () {
        yield* keepFocus;
        const content = tab();
        const button = add(content, "button", { "aria-label": "Close" });
        button.focus();
        lostFocus(button);
        yield* mutated;
        const moved = add(document.body, "button", { "aria-label": "Moved" });
        moved.focus();
        home(content);
        yield* mutated;
        expect(label()).toBe("Moved");
      }),
    ),
  );

  it.effect("does not fight an intent that is set", () =>
    Effect.scoped(
      Effect.gen(function* () {
        activation(true);
        const focus = yield* keepFocus;
        const content = tab();
        const field = home(content);
        focus.opened(content);
        heir(content);
        field.remove();
        yield* mutated;
        expect(document.activeElement).not.toBe(field);
      }),
    ),
  );
});

describe("closing the window", () => {
  it.effect("removes its listeners and stops observing", () =>
    Effect.gen(function* () {
      const added: Array<string> = [];
      const removed: Array<string> = [];
      const add = document.addEventListener.bind(document);
      const remove = document.removeEventListener.bind(document);
      document.addEventListener = ((type: string, ...rest: [never]) => {
        added.push(type);
        add(type, ...rest);
      }) as typeof document.addEventListener;
      document.removeEventListener = ((type: string, ...rest: [never]) => {
        removed.push(type);
        remove(type, ...rest);
      }) as typeof document.removeEventListener;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          document.addEventListener = add;
          document.removeEventListener = remove;
        }),
      );
      let disconnected = 0;
      const disconnect = Reflect.get(MutationObserver.prototype, "disconnect") as () => void;
      MutationObserver.prototype.disconnect = function (this: MutationObserver) {
        disconnected += 1;
        disconnect.call(this);
      };
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          MutationObserver.prototype.disconnect = disconnect;
        }),
      );
      activation(true);
      const scope = yield* Scope.make();
      const focus = yield* Effect.provideService(keepFocus, Scope.Scope, scope);
      const content = tab();
      focus.opened(content);
      expect(added.length).toBeGreaterThan(0);
      yield* Scope.close(scope, Exit.void);
      expect(removed.toSorted()).toStrictEqual(added.toSorted());
      expect(disconnected).toBeGreaterThan(0);
      home(content);
      yield* mutated;
      expect(document.activeElement).toBe(document.body);
    }).pipe(Effect.scoped),
  );
});
