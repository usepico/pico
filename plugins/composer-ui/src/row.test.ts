// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionName } from "@usepico/kernel-api";
import { ComposerUi, type RowItem } from "@usepico/composer-ui/api";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { warningsInto } from "@usepico/kernel/testing";
import { UiPlugin } from "@usepico/ui/client";
import { daemonDouble, openWindow, ownPicker, show } from "../test/composer.ts";
import {
  attach,
  model,
  send,
  s1,
  s2,
  dom,
  idle,
  left,
  right,
  arranging,
  chip,
  press,
  until,
  rowIs,
  mark,
  names,
  blankSend,
} from "../test/row.ts";

describe("the items of the row", () => {
  it.effect("starts the hook's value with attach and model on the left and send on the right", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const seen: Array<ReadonlyArray<RowItem>> = [];
      const watcher = UiPlugin.define(UiPlugin.api("acme/watch", {}), {
        hooks: [
          ComposerUi.hooks.row.on("init", (items) => {
            seen.push(items);
            return items;
          }),
        ],
      });
      yield* show(daemon, s1, undefined, [watcher]);
      yield* settled(() => seen.length > 0);
      expect(seen[0]).toStrictEqual([left(attach), left(model), right(send)]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows pico's own items in that order when no plugin arranges them", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, ownPicker);
      yield* rowIs(element, ["attach", "model", "send"]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows the left items in list order and then the right items in list order", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const one = chip("acme/one", "right");
      const two = chip("acme/two");
      const { element } = yield* show(daemon, s1, ownPicker, [
        one.plugin,
        two.plugin,
        arranging("acme/zed", () => [
          right(model),
          left(send),
          right(one.type),
          left(two.type),
          left(attach),
        ]),
      ]);
      yield* rowIs(element, ["send", two.type, "attach", "model", one.type]);
    }).pipe(Effect.scoped),
  );

  for (const [dropped, rest] of [
    [attach, ["model", "send"]],
    [model, ["attach", "send"]],
    [send, ["attach", "model"]],
  ] as const)
    it.effect(`shows the rest of the row when a handler drops ${dropped}`, () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1, ownPicker, [
          arranging("acme/zed", (items) => items.filter(({ type }) => type !== dropped)),
        ]);
        yield* rowIs(element, rest);
      }).pipe(Effect.scoped),
    );

  it.effect("moves an item to the other side when a handler changes its side", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, ownPicker, [
        arranging("acme/zed", () => [left(send), right(attach), left(model)]),
      ]);
      yield* rowIs(element, ["send", "model", "attach"]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows no item for a type whose Feature no plugin provides", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const ghost = ActionName.make("acme/ghost/chip");
      const one = chip("acme/one");
      const { element } = yield* show(daemon, s1, ownPicker, [
        UiPlugin.define(UiPlugin.api("acme/ghost", {}), {
          hooks: [ComposerUi.hooks.row.on("extend", (items) => [...items, left(ghost)])],
        }),
        one.plugin,
      ]);
      yield* rowIs(element, ["attach", "model", one.type, "send"]);
      expect(element.textContent).not.toContain("missing");
    }).pipe(Effect.scoped),
  );

  it.effect("gives an item the session of its composer", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const one = chip("acme/one", "left", (session) => `one ${session}`);
      const { element } = yield* show(daemon, s2, undefined, [one.plugin]);
      yield* until(() => element.querySelector("[data-item]") !== null);
      expect(element.querySelector("[data-item]")?.textContent).toBe(`one ${s2}`);
      expect(element.querySelector('[data-testid="composer-ui/row"] [data-item]')).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});

describe("a handler of the row that breaks its rules", () => {
  const bad: ReadonlyArray<readonly [string, () => ReadonlyArray<RowItem>]> = [
    [
      "throws",
      () => {
        throw new Error("the handler broke");
      },
    ],
    ["returns an item the schema rejects", () => [{ type: attach, side: "middle" } as never]],
    ["lists a type twice", () => [left(attach), left(attach), left(model), right(send)]],
    [
      "adds a type of another plugin",
      () => [left(attach), left(model), right(send), left(ActionName.make("acme/other/chip"))],
    ],
  ];
  for (const [what, items] of bad)
    it.effect(`is skipped whole, with a warning that names its plugin, when it ${what}`, () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const good = chip("acme/good", "right");
        const { element } = yield* show(daemon, s1, ownPicker, [
          good.plugin,
          UiPlugin.define(UiPlugin.api("acme/bad", {}), {
            hooks: [ComposerUi.hooks.row.on("filter", items)],
          }),
        ]);
        yield* settled(() => warnings.length > 0);
        yield* rowIs(element, ["attach", "model", "send", good.type]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("acme/bad");
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    });
});

describe("a row without a send item", () => {
  it.effect(
    "still sends on Enter, and shows the Stop button at the right end while a run is open",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1, ownPicker, [
          arranging("acme/zed", (items) => items.filter(({ type }) => type !== send)),
        ]);
        yield* rowIs(element, ["attach", "model"]);
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        pressEnter(field, {});
        yield* until(() => daemon.sent.length === 1);
        yield* mark(daemon, "run-start");
        yield* until(() => names(element).at(-1) === "send");
        expect(element.querySelector("button[data-stop]")?.textContent).toBe("Stop");
        press(element, "button[data-stop]");
        yield* until(() => daemon.interrupted.length === 1);
        expect(daemon.interrupted).toStrictEqual([s1]);
        yield* mark(daemon, "run-end");
        yield* until(() => names(element).length === 2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops a run from pico's own Stop button when a plugin replaced the send view with one that draws nothing",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, field } = yield* show(daemon, s1, ownPicker, [
          blankSend,
          arranging("acme/zed", (items) => items.filter(({ type }) => type !== send)),
        ]);
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        pressEnter(field, {});
        yield* until(() => daemon.sent.length === 1);
        yield* mark(daemon, "run-start");
        yield* until(() => element.querySelector("button[data-stop]") !== null);
        press(element, "button[data-stop]");
        yield* until(() => daemon.interrupted.length === 1);
        expect(daemon.interrupted).toStrictEqual([s1]);
      }).pipe(Effect.scoped),
  );

  it.effect("stops a run from the Stop button when the list holds nothing at all", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, ownPicker, [arranging("acme/zed", () => [])]);
      yield* rowIs(element, []);
      yield* mark(daemon, "run-start");
      yield* until(() => element.querySelector("button[data-stop]") !== null);
      press(element, "button[data-stop]");
      yield* until(() => daemon.interrupted.length === 1);
      expect(daemon.interrupted).toStrictEqual([s1]);
    }).pipe(Effect.scoped),
  );
});

describe("the row when a hooks Stream changes its list", () => {
  it.effect(
    "keeps the field node, its text and an open composition, and keeps a focused Send in place",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const one = chip("acme/one");
        const { show: open, reload } = yield* openWindow(daemon, ownPicker, undefined, [
          { ...one.plugin, hooks: [] },
        ]);
        const { element, field } = yield* open(s1);
        typeInto(field, "ni");
        yield* settled(() => fieldText(field) === "ni");
        field.dispatchEvent(new dom.CompositionEvent("compositionstart", { bubbles: true }));
        const button = element.querySelector('button[type="submit"]') as unknown as {
          focus: () => void;
        };
        button.focus();
        yield* reload([one.plugin]);
        yield* until(() => names(element).includes(one.type));
        expect(messageField(element)).toBe(field);
        expect(fieldText(field)).toBe("ni");
        expect(element.querySelector('button[type="submit"]')).toBe(button);
        expect(dom.document.activeElement).toBe(button);
        field.dispatchEvent(new dom.CompositionEvent("compositionend", { bubbles: true }));
        yield* idle;
        expect(daemon.sent).toStrictEqual([]);
        expect(fieldText(field)).toBe("ni");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the field node and the draft when an item moves to the other side, which draws it again and drops its focus",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { show: open, reload } = yield* openWindow(daemon, ownPicker, undefined, []);
        const { element, field } = yield* open(s1);
        typeInto(field, "hello");
        yield* settled(() => fieldText(field) === "hello");
        const button = element.querySelector('button[type="submit"]') as unknown as {
          focus: () => void;
        };
        button.focus();
        yield* reload([arranging("acme/zed", () => [left(send), right(attach), left(model)])]);
        yield* until(() => names(element).join() === "send,model,attach");
        expect(dom.document.activeElement).toBe(dom.document.body);
        expect(messageField(element)).toBe(field);
        expect(fieldText(field)).toBe("hello");
        click(element, 'button[type="submit"]');
        yield* until(() => daemon.sent.length === 1);
      }).pipe(Effect.scoped),
  );
});
