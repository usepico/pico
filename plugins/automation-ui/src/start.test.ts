// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { AutomationPage, ExecutionPage } from "@usepico/automation-ui/api";
import { type Page, picoDouble, settled, show, wait } from "../test/automation.ts";

const now = 1_700_000_000_000;

const check = {
  name: "acme/ci/check",
  description: "Checks a pull request.",
  crons: [],
  cronsOn: true,
  payload: {
    type: "object",
    properties: {
      repo: { type: "string" },
      pr: { type: "integer" },
      mode: { type: "string", enum: ["quick", "full"] },
      dry: { type: "boolean" },
      owner: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
    required: ["repo", "pr", "mode", "dry"],
  },
};

const open = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const page = yield* show(AutomationPage, { automation: "acme/ci/check" }, pico.layer);
    yield* pico.executions("acme/ci/check", []);
    yield* pico.overview([
      {
        automation: "acme/ci/check",
        crons: [],
        cronsOn: true,
        next: null,
        running: [],
        last: null,
      },
    ]);
    yield* wait("1 second");
    yield* page.click(page.byText("button", "Start"));
    return page;
  });

const field = (page: Page, name: string) => page.one(`[id="acme/ci/check/${name}"]`);

const radio = (page: Page, name: string, option: string) =>
  page.all(`[id="acme/ci/check/${name}"] [role=radio]`).find((each) => each.textContent === option);

describe("the form that starts an execution", () => {
  it.effect(
    "names each missing value at once and starts nothing, and names a text that is no integer at its field",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        const page = yield* open(pico);
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(page.alerts()).toStrictEqual([
          "Please fill out this field.",
          "Please fill out this field.",
          "Please select one of these options.",
        ]);
        expect(pico.state.starts).toStrictEqual([]);
        expect(globalThis.document.activeElement?.id).toBe("acme/ci/check/repo");
        yield* page.type(field(page, "repo"), "acme/shop");
        yield* page.type(field(page, "pr"), "1.5");
        yield* page.click(radio(page, "mode", "quick"));
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(page.alerts()).toStrictEqual(["Please enter a whole number."]);
        expect(pico.state.starts).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts exactly the payload typed, with an untouched required boolean false and an empty optional field left out",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        const page = yield* open(pico);
        yield* page.type(field(page, "repo"), "acme/shop");
        yield* page.type(field(page, "pr"), "12");
        yield* page.click(radio(page, "mode", "full"));
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(pico.state.starts).toHaveLength(1);
        expect(pico.state.starts[0]).toMatchObject({
          automation: "acme/ci/check",
          payload: { repo: "acme/shop", pr: 12, mode: "full", dry: false },
        });
        expect(Object.keys(pico.state.starts[0]?.["payload"] as object)).not.toContain("owner");
        expect(pico.state.opened).toStrictEqual([
          {
            feature: "pico/automation-ui/execution",
            props: { execution: pico.state.starts[0]?.["id"] },
            where: "beside",
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens the page of the execution that was started even if a field was edited while the start was on its way",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        pico.state.startAnswer = () =>
          Effect.sleep("2 seconds").pipe(Effect.as({ _tag: "Started" }));
        const page = yield* open(pico);
        yield* page.type(field(page, "repo"), "acme/shop");
        yield* page.type(field(page, "pr"), "12");
        yield* page.click(radio(page, "mode", "full"));
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        yield* page.type(field(page, "repo"), "acme/shop2");
        yield* wait("3 seconds");
        expect(pico.state.starts).toHaveLength(1);
        expect(pico.state.opened).toStrictEqual([
          {
            feature: "pico/automation-ui/execution",
            props: { execution: pico.state.starts[0]?.["id"] },
            where: "beside",
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("chooses an enum with the arrow keys and moves the focus with the choice", () =>
    Effect.gen(function* () {
      const pico = picoDouble([check]);
      const page = yield* open(pico);
      yield* page.click(radio(page, "mode", "quick"));
      const press = (key: string) =>
        Effect.suspend(() => {
          radio(page, "mode", "quick")?.dispatchEvent(
            new (globalThis as never as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent(
              "keydown",
              { key, bubbles: true, cancelable: true },
            ),
          );
          return settled();
        });
      yield* press("ArrowRight");
      const checked = () =>
        page
          .all(`[id="acme/ci/check/mode"] [role=radio]`)
          .filter((each) => each.getAttribute("aria-checked") === "true")
          .map((each) => each.textContent);
      expect(checked()).toStrictEqual(["full"]);
      expect(globalThis.document.activeElement?.textContent).toBe("full");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "puts pico's answer about a value at the field its path names, and keeps the text",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        pico.state.startAnswer = () =>
          Effect.succeed({
            _tag: "InvalidPayload",
            message: 'Expected a string matching the RegExp ^[a-z]+$\n  at ["repo"]',
          });
        const page = yield* open(pico);
        yield* page.type(field(page, "repo"), "BAD");
        yield* page.type(field(page, "pr"), "1");
        yield* page.click(radio(page, "mode", "quick"));
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(page.alerts()).toStrictEqual(["Expected a string matching the RegExp ^[a-z]+$"]);
        expect(field(page, "repo")?.parentElement?.querySelector("[role=alert]")?.textContent).toBe(
          "Expected a string matching the RegExp ^[a-z]+$",
        );
        expect((field(page, "repo") as unknown as HTMLInputElement).value).toBe("BAD");
        expect(pico.state.opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks with one id for the same payload again after pico was away, and for a new one once the payload changes",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        const page = yield* open(pico);
        yield* page.type(field(page, "repo"), "acme/shop");
        yield* page.type(field(page, "pr"), "1");
        yield* page.click(radio(page, "mode", "quick"));
        pico.state.startAnswer = () =>
          Effect.succeed({ _tag: "InvalidPayload", message: "no\n  at []" });
        const press = () =>
          page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        yield* press();
        yield* press();
        const ids = pico.state.starts.map(({ id }) => id);
        expect(ids).toHaveLength(2);
        expect(ids[1]).toBe(ids[0]);
        yield* page.type(field(page, "pr"), "2");
        yield* press();
        expect(pico.state.starts[2]?.["id"]).not.toBe(ids[0]);
      }).pipe(Effect.scoped),
  );

  it.effect("asks pico once when Start is pressed again before the answer came", () =>
    Effect.gen(function* () {
      const pico = picoDouble([check]);
      pico.state.startAnswer = () =>
        Effect.as(Effect.sleep("1 second"), { _tag: "Started" } as const);
      const page = yield* open(pico);
      yield* page.type(field(page, "repo"), "acme/shop");
      yield* page.type(field(page, "pr"), "1");
      yield* page.click(radio(page, "mode", "quick"));
      const start = () =>
        page.all("button").findLast((button) => (button.textContent ?? "").startsWith("Start"));
      yield* page.click(start());
      yield* page.click(start());
      yield* wait("2 seconds");
      expect(pico.state.starts).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "makes a field for each property whatever $ref and Effect's number make of the schema, and one JSON field for a payload that is no object",
    () =>
      Effect.gen(function* () {
        const refs = {
          name: "acme/ci/check",
          description: "",
          crons: [],
          cronsOn: true,
          payload: {
            $ref: "#/$defs/Payload",
            $defs: {
              Payload: {
                type: "object",
                properties: {
                  count: {
                    anyOf: [
                      { type: "number" },
                      { type: "string", enum: ["Infinity", "-Infinity", "NaN"] },
                    ],
                  },
                  kind: { $ref: "#/$defs/Kind" },
                  either: { anyOf: [{ $ref: "#/$defs/Kind" }, { $ref: "#/$defs/Other" }] },
                  nested: { type: "object" },
                },
                required: ["count"],
              },
              Kind: { type: "string", enum: ["a", "b"] },
              Other: { const: "c", type: "string" },
            },
          },
        };
        const pico = picoDouble([refs]);
        const page = yield* open(pico);
        yield* page.type(field(page, "count"), "x");
        yield* page.type(field(page, "nested"), "{");
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(page.alerts()).toStrictEqual(["Please enter a number.", "Please enter valid JSON."]);
        expect(field(page, "kind")?.getAttribute("role")).toBe("radiogroup");
        expect(field(page, "either")?.getAttribute("role")).toBe("radiogroup");
        yield* page.type(field(page, "count"), "2.5");
        yield* page.type(field(page, "nested"), '{"a": 1}');
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(pico.state.starts[0]?.["payload"]).toStrictEqual({ count: 2.5, nested: { a: 1 } });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is marked as not pressable while pico is away, and a press then starts nothing and keeps the text",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        const page = yield* open(pico);
        yield* page.type(field(page, "repo"), "acme/shop");
        yield* page.type(field(page, "pr"), "1");
        yield* page.click(radio(page, "mode", "quick"));
        pico.state.connected = false;
        yield* wait("2 seconds");
        expect(page.text()).toContain("pico is not connected");
        const start = page.all("button").findLast((button) => button.textContent === "Start");
        expect(start?.getAttribute("aria-disabled")).toBe("true");
        yield* page.click(start);
        expect(pico.state.starts).toStrictEqual([]);
        expect(page.alerts()).toStrictEqual([]);
        expect((field(page, "repo") as unknown as HTMLInputElement).value).toBe("acme/shop");
        yield* settled();
      }).pipe(Effect.scoped),
  );
  it.effect("chooses among numbers and sends the one chosen as a number", () =>
    Effect.gen(function* () {
      const pico = picoDouble([
        {
          ...check,
          payload: {
            type: "object",
            properties: { level: { type: "number", enum: [1, 2] } },
            required: ["level"],
          },
        },
      ]);
      const page = yield* open(pico);
      expect(field(page, "level")?.getAttribute("role")).toBe("radiogroup");
      yield* page.click(radio(page, "level", "2"));
      yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
      expect(pico.state.starts[0]?.["payload"]).toStrictEqual({ level: 2 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the focus on an option of an enum that is not chosen yet, where the arrow keys work",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([
          {
            ...check,
            payload: {
              type: "object",
              properties: { mode: { type: "string", enum: ["quick", "full"] } },
              required: ["mode"],
            },
          },
        ]);
        const page = yield* open(pico);
        expect(globalThis.document.activeElement?.textContent).toBe("quick");
        (globalThis.document.activeElement as HTMLElement).blur();
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Start"));
        expect(globalThis.document.activeElement?.getAttribute("role")).toBe("radio");
        expect(globalThis.document.activeElement?.textContent).toBe("quick");
      }).pipe(Effect.scoped),
  );

  it.effect("does not open the form while pico is away", () =>
    Effect.gen(function* () {
      const pico = picoDouble([check]);
      yield* TestClock.setTime(now);
      const page = yield* show(AutomationPage, { automation: "acme/ci/check" }, pico.layer);
      yield* pico.executions("acme/ci/check", []);
      yield* wait("1 second");
      pico.state.connected = false;
      yield* wait("2 seconds");
      yield* page.click(page.byText("button", "Start"));
      expect(page.all("form")).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reads the automations again when pico was gone for a second and came back changed",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        const page = yield* open(pico);
        expect(field(page, "repo")).toBeDefined();
        yield* wait("300 millis");
        pico.state.connected = false;
        yield* wait("1 second");
        pico.state.registered = [
          { ...check, payload: { type: "object", properties: { branch: { type: "string" } } } },
        ];
        pico.state.connected = true;
        yield* wait("1 second");
        yield* page.click(page.all("button").findLast((button) => button.textContent === "Cancel"));
        yield* page.click(page.byText("button", "Start"));
        expect(field(page, "branch")).toBeDefined();
        expect(field(page, "repo")).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the payload of Start again to the page it opened, and to no other page of the automation",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([check]);
        yield* TestClock.setTime(now);
        // The pages share one window, so one Handover.
        const window = Layer.succeedContext(yield* Layer.build(pico.layer));
        const id = "01EXEC";
        const from = yield* show(ExecutionPage, { execution: id }, window);
        yield* pico.follow(id, {
          id,
          automation: "acme/ci/check",
          parent: null,
          label: null,
          status: "succeeded",
          errorLine: null,
          started: now - 60_000,
          ended: now,
          result: null,
          error: null,
          payload: { repo: "acme/shop", pr: 9 },
          steps: [],
          slots: [],
          startedBy: null,
          children: [],
          holders: [],
        });
        yield* pico.lines(id, []);
        yield* pico.executions("acme/ci/check", []);
        yield* wait("1 second");
        // A page of the automation that is open somewhere else, and the one Start again opens.
        const hidden = yield* show(AutomationPage, { automation: "acme/ci/check" }, window);
        yield* from.click(from.byText("button", "Start again"));
        const opened = pico.state.opened.at(-1);
        expect(opened).toMatchObject({ feature: "pico/automation-ui/automation", where: "reuse" });
        const props = opened?.props as { automation: string; handover: string };
        const landed = yield* show(AutomationPage, props, window);
        yield* wait("1 second");
        expect(landed.all("form")).toHaveLength(1);
        expect((field(landed, "repo") as unknown as HTMLInputElement).value).toBe("acme/shop");
        expect(hidden.all("form")).toHaveLength(0);
        const reloaded = yield* show(AutomationPage, props, window);
        yield* wait("1 second");
        expect(reloaded.all("form")).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});
