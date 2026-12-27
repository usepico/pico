// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  daemonDouble,
  formMaking,
  platform,
  send,
  sessionIn,
  settled,
  show,
  workspace,
} from "../test/tree.ts";

const [demo, shop] = [workspace(1, "demo"), workspace(3, "shop")];
const idle = settled(() => false);

describe("New workspace in the session tree", () => {
  const withForm = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const element = yield* show(daemon.layer, formMaking(shop));
    const button = () => element.querySelector("nav > button")?.textContent;
    yield* settled(() => button() !== undefined);
    return { ...daemon, element, button };
  });

  it.effect(
    "takes the place of New session while no workspace is open, and the workspace that its form made gets a new session at once",
    () =>
      Effect.gen(function* () {
        const { element, button, opened, drafts, set } = yield* withForm;
        expect(button()).toBe("New workspace");
        expect(element.querySelector("form")).toBeNull();
        click(element, "nav > button");
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button:last-child");
        yield* settled(() => element.querySelector("form") === null);
        yield* idle;
        expect([element.querySelector("form"), opened]).toStrictEqual([null, []]);

        click(element, "nav > button");
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button");
        yield* settled(() => opened.length > 0);
        expect(element.querySelector("form")).toBeNull();
        expect(opened).toMatchObject([
          { feature: "pico/conversation-ui/conversation", where: "reuse" },
        ]);
        expect((yield* drafts.of(sessionIn(opened[0]?.props))).start?.workspace).toBe(shop.id);
        yield* set.workspaces([shop]);
        yield* settled(() => button() === "New session");
        expect(button()).toBe("New session");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the first session of the workspace beside the conversation in use when it was clicked with the key for that",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { element, opened } = yield* withForm;
        send(element, "nav > button", "click", { metaKey: true });
        yield* settled(() => element.querySelector("form") !== null);
        click(element, "form button");
        yield* settled(() => opened.length > 0);
        expect(opened.map(({ where }) => where)).toStrictEqual(["beside"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps its form when the first workspace comes from elsewhere meanwhile", () =>
    Effect.gen(function* () {
      const { element, button, set } = yield* withForm;
      const first = element.querySelector("nav > button");
      click(element, "nav > button");
      yield* settled(() => element.querySelector("form") !== null);
      const form = element.querySelector("form");
      yield* set.workspaces([demo]);
      yield* settled(() => button() === "New session");
      expect(button()).toBe("New session");
      expect(element.querySelector("form")).toBe(form);
      expect(element.querySelector("nav > button")).toBe(first);
    }).pipe(Effect.scoped),
  );

  it.effect("says that there is no form while no plugin provides one", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const element = yield* show(daemon.layer);
      yield* settled(() => element.querySelector("nav > button") !== null);
      click(element, "nav > button");
      yield* settled(() => element.querySelector('[role="alert"]') !== null);
      expect(element.querySelector('[role="alert"]')?.textContent).toBe(
        "The form for a new workspace is not available",
      );
    }).pipe(Effect.scoped),
  );
});
