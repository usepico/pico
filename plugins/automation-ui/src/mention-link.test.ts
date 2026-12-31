// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { automationMention } from "@usepico/automation/api";
import { AutomationPage } from "@usepico/automation-ui/api";
import automationUi from "@usepico/automation-ui/ui";
import { writeMention } from "@usepico/mentions/api";
import { claimedTarget } from "@usepico/ui/testing";
import { picoDouble, show, wait } from "../test/automation.ts";

const hrefOf = (id: string, type = automationMention) =>
  writeMention({ label: "x", type, id }).slice(5, -1);

const notice = "Could not find automation acme/ops/tick. Its plugin may be off, or it was removed.";

describe("an automation mention", () => {
  for (const id of ["acme/ops/tick", "acme/ops/clean up (old)", "acme/ops/日报", "a/b?c#d&e%f"])
    it.effect(`opens the page of the automation ${id}`, () =>
      Effect.gen(function* () {
        expect(yield* claimedTarget([automationUi], { href: hrefOf(id) })).toStrictEqual({
          feature: "pico/automation-ui/automation",
          props: { automation: id },
        });
      }),
    );

  it.effect("is not claimed for another type", () =>
    Effect.gen(function* () {
      expect(
        yield* claimedTarget([automationUi], {
          href: hrefOf("acme/ops/tick", "pico/skills/skill"),
        }),
      ).toBeNull();
    }),
  );
});

describe("the page of an automation that is not registered", () => {
  it.effect("says so once the registry has answered, and keeps the executions listed", () =>
    Effect.gen(function* () {
      const pico = picoDouble([]);
      const page = yield* show(AutomationPage, { automation: "acme/ops/tick" }, pico.layer);
      yield* pico.executions("acme/ops/tick", [
        {
          id: "acme/ops/tick@1",
          automation: "acme/ops/tick",
          parent: null,
          label: "old run",
          status: "succeeded",
          errorLine: null,
          started: 1,
          ended: 2,
        },
      ]);
      yield* wait("1 second");
      expect(page.text()).toContain(notice);
      expect(page.text()).toContain("old run");
    }),
  );

  it.effect("says nothing about a registered automation", () =>
    Effect.gen(function* () {
      const pico = picoDouble([
        {
          name: "acme/ops/tick",
          description: "Does a small thing.",
          crons: [],
          cronsOn: true,
          payload: { type: "object", properties: {} },
        },
      ]);
      const page = yield* show(AutomationPage, { automation: "acme/ops/tick" }, pico.layer);
      yield* pico.executions("acme/ops/tick", []);
      yield* wait("1 second");
      expect(page.text()).toContain("Does a small thing.");
      expect(page.text()).not.toContain(notice);
    }),
  );

  it.effect("says nothing while pico is away, since the registry may be out of date", () =>
    Effect.gen(function* () {
      const pico = picoDouble([]);
      pico.state.connected = false;
      const page = yield* show(AutomationPage, { automation: "acme/ops/tick" }, pico.layer);
      yield* wait("1 second");
      expect(page.text()).not.toContain(notice);
    }),
  );

  it.effect(
    "says nothing when the request for the automations failed, since the list is then empty or old",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([]);
        pico.state.listFails = true;
        const page = yield* show(AutomationPage, { automation: "acme/ops/tick" }, pico.layer);
        yield* pico.executions("acme/ops/tick", []);
        yield* wait("1 second");
        expect(page.text()).not.toContain(notice);
      }),
  );
});
