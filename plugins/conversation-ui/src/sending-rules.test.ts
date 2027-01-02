// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { pressEnter, reached, settled, typeInto } from "@usepico/composer-ui/testing";
import { rewindUi } from "@usepico/rewind-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { daemonDouble, entry, reply, rowsOf, said, show } from "../test/conversation.ts";

const done = () => entry(s1, "run-end", { _tag: "Done" });
const answer = (text: string) => [
  entry(s1, "run-start", {}),
  reply(0, [{ type: "text", text }]),
  done(),
];

type Dom = Parameters<typeof rowsOf>[0];
type Clickable = { click: () => void };
const dom = globalThis as unknown as {
  document: { activeElement: Element | null };
};

const editButtons = (element: Dom) => element.querySelectorAll('[data-testid="rewind-ui/edit"]');
const position = (element: Dom) =>
  element.querySelector('[data-testid="rewind-ui/position"]')?.textContent ?? null;

// A, then B taken back for B2, whose run is still open.
const openRunOfB2 = () => {
  const first = [said("A"), ...answer("a")];
  const b = said("B");
  const taken = [b, ...answer("b")];
  const rewind = entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 });
  return { first, b, all: [...first, ...taken, rewind, said("B2"), entry(s1, "run-start", {})] };
};

describe("the rules of sending from versions", () => {
  // What the page shows once the microtasks that follow a click have run, and no other task has: a key pressed
  // right after the click meets this page.
  const afterClick = (click: () => void, drawn: string) =>
    Effect.promise(async () => {
      click();
      for (let n = 0; n < 50; n++) await Promise.resolve();
      return drawn;
    });
  const editField = (element: Dom) =>
    element.querySelector('[data-testid="composer-ui/edit-field"]');

  it.effect("draws the edit in the task of the click on Edit, before any other task runs", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([said("A"), ...answer("a"), said("B"), ...answer("b")]);
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => editButtons(element).length === 2);
      yield* afterClick(() => (editButtons(element)[1] as never as Clickable).click(), "");
      expect(editField(element)).not.toBeNull();
      expect(position(element)).toBe("2/2");
      expect(element.querySelectorAll("li").length).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  );

  it.effect("does the same for an arrow that leads to the edit", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([said("A"), ...answer("a"), said("B"), ...answer("b")]);
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => editButtons(element).length === 2);
      (editButtons(element)[1] as never as Clickable).click();
      yield* reached(() => editField(element) !== null);
      (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
      yield* reached(() => position(element) === "1/2");
      expect(editField(element)).toBeNull();
      yield* afterClick(
        () =>
          (element.querySelector('[data-testid="rewind-ui/next"]') as never as Clickable).click(),
        "",
      );
      expect(editField(element)).not.toBeNull();
      expect(position(element)).toBe("2/2");
    }).pipe(Effect.scoped),
  );

  it.effect("does not stop the run of version 2 from the bottom button while version 1 shows", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(openRunOfB2().all);
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => position(element) === "2/2");
      (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
      yield* reached(() => position(element) === "1/2");
      (
        element.querySelector(
          '[data-testid="composer-ui/row"] button[type="submit"]',
        ) as never as Clickable
      ).click();
      yield* settled(() => false);
      expect(daemon.interrupted).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  // B is edited to B2 and the take-back fails: B2 is unsent in its place.
  const failedB2 = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const first = [said("A"), ...answer("a")];
    yield* daemon.commit([...first, said("B"), ...answer("b")]);
    const shown = yield* show(daemon, s1, [rewindUi]);
    const { element } = shown;
    yield* reached(() => editButtons(element).length === 2);
    yield* daemon.answerTakeBackNext({ _tag: "Failed", message: "pico stopped" });
    (editButtons(element)[1] as never as Clickable).click();
    yield* reached(() => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null);
    const field = element.querySelector('[data-testid="composer-ui/edit-field"]') as never;
    typeInto(field, "B2");
    yield* settled(() => false);
    pressEnter(field, {});
    yield* reached(
      () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
    );
    return { ...shown, daemon, after: first.at(-1)?.seq ?? 0 };
  });

  it.effect(
    "shows the conversation when B2 arrives after Retry of a failed B2 that the window turned away from and back to",
    () =>
      Effect.gen(function* () {
        const { daemon, element, after } = yield* failedB2;
        const click = (selector: string) =>
          (element.querySelector(selector) as never as Clickable).click();
        click('[data-testid="rewind-ui/previous"]');
        yield* reached(() => position(element) === "1/2");
        click('[data-testid="rewind-ui/next"]');
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/unsent-retry"]') !== null,
        );
        click('[data-testid="composer-ui/unsent-retry"]');
        yield* reached(() => daemon.sent.length === 1);
        const id = daemon.sent[0]?.id ?? "";
        yield* daemon.commit([
          entry(s1, "rewind", { after }),
          entry(s1, "input", { from: "pico/server", text: "B2" }, id),
          ...answer("b2"),
        ]);
        yield* reached(
          () =>
            position(element) === "2/2" &&
            element.querySelector('[data-testid="composer-ui/unsent-bubble"]') === null,
        );
        expect(element.textContent).toContain("B2");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps Retry of a failed message off while another one that takes the conversation back is on its way",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(openRunOfB2().all.slice(0, -1).concat(answer("b2")));
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(() => position(element) === "2/2");
        (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
        yield* reached(() => position(element) === "1/2");
        const field = () => element.querySelector("[data-message-field]") as never;
        yield* daemon.answerTakeBackNext({ _tag: "Failed", message: "pico stopped" });
        typeInto(field(), "X");
        yield* settled(() => false);
        pressEnter(field(), {});
        const retry = () =>
          [...element.querySelectorAll('[aria-label="Unsent message"] button')].find(
            (button) => button.textContent === "Retry",
          );
        yield* reached(() => retry() !== undefined);
        expect(retry()?.hasAttribute("disabled")).toBe(false);
        const release = yield* daemon.holdSendNext;
        typeInto(field(), "Y");
        yield* settled(() => false);
        pressEnter(field(), {});
        yield* reached(() => daemon.sent.length === 1);
        yield* reached(() => retry()?.hasAttribute("disabled") === true);
        (retry() as never as Clickable).click();
        yield* settled(() => false);
        expect(daemon.takenBack).toHaveLength(2);
        yield* release;
      }).pipe(Effect.scoped),
  );

  it.effect("shows no Edit under a message whose place has a version on its way", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit([said("A"), ...answer("a"), said("B"), ...answer("b")]);
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => editButtons(element).length === 2);
      const release = yield* daemon.holdSendNext;
      (editButtons(element)[1] as never as Clickable).click();
      yield* reached(
        () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
      );
      const field = element.querySelector('[data-testid="composer-ui/edit-field"]') as never;
      typeInto(field, "B2");
      yield* settled(() => false);
      pressEnter(field, {});
      yield* reached(() => daemon.sent.length === 1);
      yield* reached(
        () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
      );
      // Only A has its Edit: B2 is on its way in its place.
      expect(editButtons(element)).toHaveLength(1);
      (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
      yield* reached(() => position(element) === "1/2");
      expect(editButtons(element)).toHaveLength(1);
      yield* release;
    }).pipe(Effect.scoped),
  );

  it.effect(
    "turns to the unsent message, and opens no edit, when Edit is pressed at its place",
    () =>
      Effect.gen(function* () {
        const { element } = yield* failedB2;
        (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
        yield* reached(() => position(element) === "1/2");
        expect(editButtons(element)).toHaveLength(2);
        (editButtons(element)[1] as never as Clickable).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
        );
        yield* settled(() => false);
        expect(element.querySelector('[data-testid="composer-ui/edit-field"]')).toBeNull();
        expect(position(element)).toBe("2/2");
        expect(
          element.querySelector('[data-testid="composer-ui/unsent-bubble"]')?.textContent,
        ).toContain("B2");
      }).pipe(Effect.scoped),
  );

  it.effect("changes the text of the announcement in a node that stays when an arrow turns", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { all } = openRunOfB2();
      yield* daemon.commit(all.slice(0, -1).concat(answer("b2")));
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => position(element) === "2/2");
      const status = () => element.querySelector('[data-testid="conversation-ui/announcement"]');
      const before = status();
      expect(before?.textContent).toBe("");
      (element.querySelector('[data-testid="rewind-ui/previous"]') as never as Clickable).click();
      yield* reached(() => position(element) === "1/2");
      expect(status()).toBe(before);
      expect(status()?.textContent).toBe("Version 1 of 2");
    }).pipe(Effect.scoped),
  );
});
