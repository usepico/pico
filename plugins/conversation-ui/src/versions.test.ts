// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fieldText, pressEnter, reached, settled, typeInto } from "@usepico/composer-ui/testing";
import { rewindUi } from "@usepico/rewind-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { daemonDouble, entry, reply, rowsOf, said, show } from "../test/conversation.ts";

const done = () => entry(s1, "run-end", { _tag: "Done" });
const answer = (text: string) => [
  entry(s1, "run-start", {}),
  reply(0, [{ type: "text", text }]),
  done(),
];

// A, B and C, each answered.
const session = () => [
  said("A"),
  ...answer("a"),
  said("B"),
  ...answer("b"),
  said("C"),
  ...answer("c"),
];

const rows = (element: Parameters<typeof rowsOf>[0]) =>
  rowsOf(element).map((row) => row.replace("pico/conversation-ui/", ""));

const position = (element: {
  querySelector: (selector: string) => { textContent: string | null } | null;
}) => element.querySelector('[data-testid="rewind-ui/position"]')?.textContent ?? null;

describe("editing a message where it stands", () => {
  it.effect(
    "turns B to an edit with its own text, 2/2 at once, without the messages after it, and writes nothing",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(session());
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3,
        );
        const before = daemon.sent.length;
        const edits = element.querySelectorAll('[data-testid="rewind-ui/edit"]');
        (edits[1] as unknown as { click: () => void }).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        const field = element.querySelector('[data-testid="composer-ui/edit-field"]');
        expect(fieldText(field as never)).toBe("B");
        expect(position(element as never)).toBe("2/2");
        expect(rowsOf(element)).toHaveLength(3);
        expect(daemon.sent).toHaveLength(before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns back to the conversation with the arrow and keeps the typed text in the edit",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(session());
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3,
        );
        (
          element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        typeInto(element.querySelector('[data-testid="composer-ui/edit-field"]') as never, "B2");
        yield* settled(() => false);
        (
          element.querySelector('[data-testid="rewind-ui/previous"]') as never as {
            click: () => void;
          }
        ).click();
        yield* reached(() => rowsOf(element).length === 6);
        expect(rows(element)).toHaveLength(6);
        expect(position(element as never)).toBe("1/2");
        (
          element.querySelector('[data-testid="rewind-ui/next"]') as never as { click: () => void }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        expect(
          fieldText(element.querySelector('[data-testid="composer-ui/edit-field"]') as never),
        ).toBe("B2");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the edit as one take-back to the entry before B and one message, and the bottom field keeps its text",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const all = session();
        yield* daemon.commit(all);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3,
        );
        typeInto(element.querySelector("[data-message-field]") as never, "Then open a PR");
        yield* settled(() => false);
        (
          element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        typeInto(element.querySelector('[data-testid="composer-ui/edit-field"]') as never, "B2");
        yield* settled(() => false);
        (
          element.querySelector('[data-testid="composer-ui/edit-send"]') as never as {
            click: () => void;
          }
        ).click();
        yield* reached(() => daemon.sent.length === 1);
        expect(daemon.sent[0]?.text).toBe("B2");
        expect(daemon.calls.filter((name) => name.endsWith("take-back"))).toHaveLength(1);
        const bottom = [...element.querySelectorAll("[data-message-field]")].map(
          (field) => field.textContent,
        );
        expect(bottom).toContain("Then open a PR");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns to the version that holds the seq it is asked to show, when the conversation left it out",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = [said("A"), ...answer("a")];
        const b = said("B");
        const taken = [b, ...answer("b")];
        const rewind = entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 });
        yield* daemon.commit([...first, ...taken, rewind, said("B2"), ...answer("b2")]);
        const { element, arrive } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(() => position(element as never) === "2/2");
        expect(rows(element).join(" ")).toContain("B2");
        yield* arrive({ seq: b.seq });
        yield* reached(() => position(element as never) === "1/2");
        expect(rows(element).join(" ")).not.toContain("B2");
        expect(rows(element).join(" ")).toContain(" B");
      }).pipe(Effect.scoped),
  );

  it.effect("gives the focus to Edit of the message when its edit is discarded", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(session());
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3);
      (
        element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
          click: () => void;
        }
      ).click();
      yield* reached(
        () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
      );
      (
        element.querySelector('[data-testid="rewind-ui/previous"]') as never as {
          click: () => void;
        }
      ).click();
      yield* reached(() => position(element as never) === "1/2");
      (
        element.querySelector('[data-testid="rewind-ui/next"]') as never as { click: () => void }
      ).click();
      yield* reached(
        () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
      );
      (
        element.querySelector('[data-testid="composer-ui/edit-discard"]') as never as {
          click: () => void;
        }
      ).click();
      yield* reached(
        () => element.querySelector('[data-testid="composer-ui/edit-field"]') === null,
      );
      yield* reached(
        () =>
          (
            globalThis as unknown as {
              document: { activeElement: { getAttribute: (n: string) => string | null } | null };
            }
          ).document.activeElement?.getAttribute("data-testid") === "rewind-ui/edit",
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends the edit after the entry directly before its message, and the bottom Send is off while an edit that failed is unsent",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = [said("A"), ...answer("a")];
        yield* daemon.commit([...first, said("B"), ...answer("b")]);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 2,
        );
        const click = (selector: string, at = 0) =>
          (element.querySelectorAll(selector)[at] as never as { click: () => void }).click();
        yield* daemon.answerTakeBackNext({ _tag: "Failed", message: "pico stopped" });
        click('[data-testid="rewind-ui/edit"]', 1);
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        typeInto(element.querySelector('[data-testid="composer-ui/edit-field"]') as never, "B2");
        yield* settled(() => false);
        click('[data-testid="composer-ui/edit-send"]');
        yield* reached(() => daemon.takenBack.length === 1);
        expect(daemon.takenBack[0]?.after).toBe(first.at(-1)?.seq);
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/unsent-bubble"]') !== null,
        );
        // One bubble with the message's own text, once, and the reason, Retry and Discard under it.
        const row = element.querySelector("[data-slot]") as unknown as { textContent: string };
        expect(row.textContent.match(/B2/gu)).toHaveLength(1);
        expect(row.textContent).toContain("Sending failed: pico stopped");
        // Neither the button nor Enter at the bottom sends while the unsent message is in its place.
        typeInto(element.querySelector("[data-message-field]") as never, "C");
        yield* settled(() => false);
        const submit = element.querySelector(
          '[data-testid="composer-ui/row"] button[type="submit"]',
        );
        expect(submit?.hasAttribute("disabled")).toBe(true);
        pressEnter(element.querySelector("[data-message-field]") as never, {});
        yield* settled(() => false);
        expect(daemon.sent).toHaveLength(0);
        expect(daemon.takenBack).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the edit of the first message and says why, as no entry comes before it to go on from",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("A"), ...answer("a")]);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 1,
        );
        (
          element.querySelector('[data-testid="rewind-ui/edit"]') as never as { click: () => void }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        typeInto(element.querySelector('[data-testid="composer-ui/edit-field"]') as never, "A2");
        yield* settled(() => false);
        (
          element.querySelector('[data-testid="composer-ui/edit-send"]') as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/slot"] [role="alert"]') !== null,
        );
        expect(daemon.takenBack).toHaveLength(0);
        expect(daemon.sent).toHaveLength(0);
        expect(element.querySelector('[data-testid="composer-ui/edit-field"]')).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names the pager's arrows and announces the version, marks the arrow toward an unsent edit, and says where a send from the bottom goes on",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(session());
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3,
        );
        const click = (selector: string) =>
          (element.querySelector(selector) as never as { click: () => void }).click();
        const text = (selector: string) => element.querySelector(selector)?.textContent ?? null;
        typeInto(element.querySelector("[data-message-field]") as never, "Then open a PR");
        yield* settled(() => false);
        (
          element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        // One pager while the edit is open, in the row of the edit, and the folded bar keeps the draft.
        expect(element.querySelectorAll('[data-testid="rewind-ui/pager"]')).toHaveLength(1);
        expect(text('[data-testid="conversation-ui/announcement"]')).toBe(
          "Version 2 of 2, not sent",
        );
        expect(text('[data-testid="composer-ui/kept-draft"]')).toContain("Draft");
        expect(text('[data-testid="composer-ui/kept-draft"]')).toContain("Then open a PR");
        click('[data-testid="rewind-ui/previous"]');
        yield* reached(() => position(element as never) === "1/2");
        const next = element.querySelector('[data-testid="rewind-ui/next"]');
        expect(next?.getAttribute("aria-label")).toBe("Next version, not sent");
        expect(next?.querySelector("i")?.getAttribute("data-mark")).toBe("unsent");
        expect(text('[data-testid="conversation-ui/announcement"]')).toBe("Version 1 of 2");
        expect(element.querySelector('[data-testid="composer-ui/kept-draft"]')).toBeNull();
        // B is on the conversation, so nothing continues from another version.
        expect(element.querySelector('[data-testid="composer-ui/continues"]')).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says Continues version 1 beside Send, describes the button by it, and shows a pager at the end of a conversation whose last message was taken back",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = [said("A"), ...answer("a")];
        const taken = [said("B"), ...answer("b")];
        const rewind = entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 });
        yield* daemon.commit([...first, ...taken, rewind, said("B2"), ...answer("b2")]);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(() => position(element as never) === "2/2");
        (
          element.querySelector('[data-testid="rewind-ui/previous"]') as never as {
            click: () => void;
          }
        ).click();
        yield* reached(() => position(element as never) === "1/2");
        const note = element.querySelector('[data-testid="composer-ui/continues"]');
        expect(note?.textContent).toContain("version 1");
        const send = element.querySelector('[data-testid="composer-ui/row"] button[type="submit"]');
        expect(send?.getAttribute("aria-describedby")).toBe(note?.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a pager at the end of a conversation whose last message was taken back and not replaced",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = [said("A"), ...answer("a")];
        yield* daemon.commit([
          ...first,
          said("B"),
          ...answer("b"),
          entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 }),
        ]);
        const { element } = yield* show(daemon, s1, [rewindUi]);
        const tailOf = () => element.querySelector('[data-testid="conversation-ui/tail-pager"]');
        yield* reached(
          () =>
            tailOf()?.querySelector('[data-testid="rewind-ui/position"]')?.textContent === "2/2",
        );
        const tail = tailOf() as never as Element;
        expect(tail.querySelector('[data-testid="rewind-ui/position"]')?.textContent).toBe("2/2");
        (
          tail.querySelector('[data-testid="rewind-ui/previous"]') as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="conversation-ui/tail-pager"]') === null,
        );
        expect(position(element as never)).toBe("1/2");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a refused image off the edit it was attached to, and says why in the edit's composer and not at the bottom",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit(session());
        const { element } = yield* show(daemon, s1, [rewindUi]);
        yield* reached(
          () => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3,
        );
        (
          element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
            click: () => void;
          }
        ).click();
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/edit-field"]') !== null,
        );
        yield* daemon.failAddNext({ _tag: "Failed", message: "the image could not be decoded" });
        // Attach goes to the edit while it is open.
        const input = element.querySelector('input[type="file"]') as never as Element;
        Object.defineProperty(input, "files", {
          value: [new File(["a"], "a.png", { type: "image/png" })],
          configurable: true,
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
        yield* reached(() => daemon.added.length === 1);
        yield* reached(
          () => element.querySelector('[data-testid="composer-ui/slot"] [role="alert"]') !== null,
        );
        expect(element.querySelector('[data-testid="composer-ui/edit-form"] img')).toBeNull();
        expect(
          element.querySelector('[data-testid="composer-ui/slot"] [role="alert"]')?.textContent,
        ).toContain("a.png");
        expect(
          element.querySelectorAll('[data-testid="composer-ui/form"] ~ [role="alert"]'),
        ).toHaveLength(0);
        expect(element.querySelectorAll('[role="alert"]')).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("drops an edit that Escape leaves unchanged and keeps one that it leaves changed", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(session());
      const { element } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => element.querySelectorAll('[data-testid="rewind-ui/edit"]').length === 3);
      const editField = () => element.querySelector('[data-testid="composer-ui/edit-field"]');
      const open = () =>
        (
          element.querySelectorAll('[data-testid="rewind-ui/edit"]')[1] as never as {
            click: () => void;
          }
        ).click();
      const escape = () =>
        editField()?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }) as never,
        );
      open();
      yield* reached(() => editField() !== null);
      escape();
      yield* reached(() => editField() === null);
      // An edit that did not change is gone, and with it the pager of a message with one version.
      yield* reached(() => position(element as never) === null);
      open();
      yield* reached(() => editField() !== null);
      typeInto(editField() as never, "B2");
      yield* settled(() => false);
      escape();
      yield* reached(() => editField() === null);
      // An edit that changed stays, as version 2 of B, and is the next arrow.
      yield* reached(() => position(element as never) === "1/2");
    }).pipe(Effect.scoped),
  );
});
