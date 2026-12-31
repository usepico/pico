// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import automationUi from "@usepico/automation-ui/ui";
import composerUi from "@usepico/composer-ui/ui";
import { fieldText, typeAfter, typeInto } from "@usepico/composer-ui/testing";
import conversationUi from "@usepico/conversation-ui/ui";
import filesUi from "@usepico/files-ui/ui";
import mentionsUi from "@usepico/mentions-ui/ui";
import modelsUi from "@usepico/models-ui/ui";
import skillsUi from "@usepico/skills-ui/ui";
import { SessionId } from "@usepico/transcript/api";
import { StackStore } from "@usepico/ui-mobile/stack-store";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { demo, phoneWith, settled } from "../../../test/phone.ts";

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
});

const harbor = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const overview = (automation: string) => ({
  automation,
  crons: [],
  cronsOn: false,
  next: null,
  running: [],
  last: null,
});

const phone = phoneWith([demo], {
  uis: [
    workspacesUi,
    conversationUi,
    composerUi,
    modelsUi,
    mentionsUi,
    skillsUi,
    filesUi,
    automationUi,
  ],
  answers: {
    "pico/workspaces/of": demo,
    "pico/skills/list": [
      { name: "harbor-deploy", description: "Deploy the harbor", path: "/h/skills/harbor-deploy" },
    ],
    "pico/files-tools/find": {
      matches: [{ path: "/tmp/demo/plan.md", inside: "plan.md", ranges: [] }],
      more: false,
      complete: true,
    },
    "pico/automation/automations": [],
  },
  streams: {
    "pico/workspaces/sessions": Stream.make([harbor]).pipe(Stream.concat(Stream.never)),
    "pico/titles/list": Stream.make([{ session: harbor, title: "Harbor tide log" }]).pipe(
      Stream.concat(Stream.never),
    ),
    "pico/automation/overview": Stream.make([overview("acme/ci/check")]).pipe(
      Stream.concat(Stream.never),
    ),
  },
});

const store = StackStore.layer("a/").pipe(Layer.provide(KeyValueStore.layerMemory));

it.effect(
  "lists Skills, Files, Sessions and Automations in the message field of a conversation on the phone, and sends a session and an automation picked from them as two markers",
  () =>
    Effect.gen(function* () {
      const { press, button, pages, calls, header } = yield* phone;
      const field = () => pages.querySelector("[data-message-field]");
      yield* press("New session");
      yield* settled(() => field() !== null);
      const area = field();
      if (area === null) return yield* Effect.die("no message field");
      typeInto(area, "hello");
      yield* settled(() => header() === "hello");
      yield* press("Select model");
      yield* settled(() => document.querySelector('[role="option"]') !== null);
      document.querySelector<HTMLElement>('[role="option"]')?.click();
      yield* settled(() => button("Send")?.hasAttribute("disabled") === false);
      yield* press("Send");
      yield* settled(() => calls.length === 3);
      const session = calls[0]?.input["session"];
      yield* settled(
        () => pages.querySelector(`[aria-label="Session ${String(session)}"]`) !== null,
      );

      (area as unknown as { focus: () => void }).focus();
      typeInto(area, "@");
      const groups = () =>
        [...document.querySelectorAll('[role="group"]')].map((group) =>
          group.getAttribute("aria-label"),
        );
      yield* settled(() => groups().length === 4);
      expect(groups()).toStrictEqual(["Skills", "Files", "Sessions", "Automations"]);
      const row = (label: string) =>
        [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
          (option) => option.firstElementChild?.textContent === label,
        );
      row("Harbor tide log")?.click();
      yield* settled(() => area.querySelectorAll("[data-mention]").length === 1);
      typeAfter(area, "@");
      yield* settled(() => row("check") !== undefined);
      row("check")?.click();
      yield* settled(() => area.querySelectorAll("[data-mention]").length === 2);
      expect(fieldText(area)).toContain("Harbor tide log");
      yield* press("Send");
      const sends = () => calls.filter(({ name }) => name === "pico/loop/send");
      yield* settled(() => sends().length === 2);
      expect(sends()[1]?.input).toMatchObject({
        session,
        text: `[@Harbor tide log](mention:pico/transcript/session?id=${harbor}) [@check](mention:pico/automation/automation?id=acme%2Fci%2Fcheck) `,
      });
    }).pipe(Effect.provide(store), Effect.scoped),
);
