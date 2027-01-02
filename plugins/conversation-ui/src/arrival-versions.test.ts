// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { reached, settled } from "@usepico/composer-ui/testing";
import { rewindUi } from "@usepico/rewind-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { daemonDouble, entry, reply, said, show } from "../test/conversation.ts";
import { scrollerOf } from "../test/stood.ts";

const position = (element: {
  readonly querySelector: (selector: string) => { readonly textContent: string | null } | null;
}) => element.querySelector('[data-testid="rewind-ui/position"]')?.textContent;

describe("a jump to a message of an older version", () => {
  it.effect("turns a tab that shows the conversation, lands on the row and marks it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const answer = (text: string) => [
        entry(s1, "run-start", {}),
        reply(0, [{ type: "text", text }]),
        entry(s1, "run-end", { _tag: "Done" }),
      ];
      const first = [said("A"), ...answer("a")];
      const target = said("B");
      const taken = [target, ...answer("b")];
      const rewind = entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 });
      yield* daemon.commit([...first, ...taken, rewind, said("B2"), ...answer("b2")]);
      const { element, arrive } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => position(element) === "2/2");
      yield* arrive({ seq: target.seq });
      yield* reached(() => position(element) === "1/2");
      yield* reached(
        () =>
          element.querySelector(`[data-seqs~="${target.seq}"]`)?.hasAttribute("data-arrived") ===
          true,
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lands on the row and marks it also when the tab opens for the jump, and shows no rows before the turn",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const answer = (text: string) => [
          entry(s1, "run-start", {}),
          reply(0, [{ type: "text", text }]),
          entry(s1, "run-end", { _tag: "Done" }),
        ];
        const first = [said("A"), ...answer("a")];
        const target = said("B");
        const taken = [target, ...answer("b")];
        const rewind = entry(s1, "rewind", { after: first.at(-1)?.seq ?? 0 });
        const { element, arrive } = yield* show(daemon, s1, [rewindUi]);
        yield* arrive({ seq: target.seq });
        yield* daemon.commit([...first, ...taken, rewind, said("B2"), ...answer("b2")]);
        yield* reached(() => position(element) === "1/2");
        yield* reached(
          () =>
            element.querySelector(`[data-seqs~="${target.seq}"]`)?.hasAttribute("data-arrived") ===
            true,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("stays cancelled once the person scrolls while it waits", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const first = said("A");
      yield* daemon.commit([first]);
      const { element, arrive } = yield* show(daemon, s1, [rewindUi]);
      yield* reached(() => element.querySelector(`[data-seqs~="${first.seq}"]`) !== null);
      const target = said("B");
      const replyToB = reply(0, [{ type: "text", text: "b" }]);
      const rewind = entry(s1, "rewind", { after: first.seq });
      const latest = said("B2");
      yield* arrive({ seq: target.seq });
      yield* reached(() => element.querySelector("[data-arriving]") !== null);
      const { scroller } = scrollerOf(element);
      scroller.dispatchEvent(new Event("wheel"));
      expect(element.querySelector("[data-arriving]")).toBeNull();
      yield* daemon.commit([target, replyToB, rewind, latest]);
      yield* reached(() => element.querySelector(`[data-seqs~="${latest.seq}"]`) !== null);
      yield* settled(() => false);
      expect(position(element)).toBe("2/2");
      expect(element.querySelector(`[data-seqs~="${target.seq}"]`)).toBeNull();
    }).pipe(Effect.scoped),
  );
});
